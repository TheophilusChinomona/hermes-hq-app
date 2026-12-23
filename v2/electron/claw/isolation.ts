import { createHash } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpsRequest, type RequestOptions } from 'node:https'
import type { ClientRequest, IncomingMessage } from 'node:http'
import { publicAddress } from '../linkPreview'

export const isolatedPermissionsPolicy =
  'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), payment=()'

export const disableNetworkApisScript =
  "for(const n of['RTCPeerConnection','webkitRTCPeerConnection','WebTransport'])Object.defineProperty(window,n,{value:undefined,configurable:false,writable:false})"

export const disableNetworkApisHash =
  "'sha256-" + createHash('sha256').update(disableNetworkApisScript, 'utf8').digest('base64') + "'"

export function isolatedHeaders(policy: string): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': policy,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-DNS-Prefetch-Control': 'off',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': isolatedPermissionsPolicy,
  }
}

function allowsInlineWithoutHash(value: string) {
  const tokens = value.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase())
  const hasUnsafeInline = tokens.includes("'unsafe-inline'")
  const overridden = tokens.some(
    (t) =>
      t === "'strict-dynamic'" ||
      /^'(?:nonce|sha256|sha384|sha512)-[^']+'$/.test(t),
  )
  return hasUnsafeInline && !overridden
}

function addGuardHash(value: string) {
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === "'none'") return disableNetworkApisHash
  if (allowsInlineWithoutHash(trimmed)) return trimmed
  if (trimmed.split(/\s+/).includes(disableNetworkApisHash)) return trimmed
  return trimmed + ' ' + disableNetworkApisHash
}

// Authorize the exact SHA-256 of `disableNetworkApisScript` across every
// comma-separated CSP policy without weakening the policy for widget scripts.
export function allowGuardInPolicy(policy: string): string {
  return policy
    .replace(/[\r\n\x00]/g, ' ')
    .split(',')
    .map((part) => {
      const directives = part
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
      if (!directives.length) return part.trim()
      const parsed = directives.map((entry) => {
        const space = /\s/.exec(entry)
        const name = (space ? entry.slice(0, space.index) : entry).toLowerCase()
        const value = space ? entry.slice(space.index).trim() : ''
        return { name, value }
      })
      const elemIdx = parsed.findIndex((d) => d.name === 'script-src-elem')
      const scriptIdx = parsed.findIndex((d) => d.name === 'script-src')
      const defaultIdx = parsed.findIndex((d) => d.name === 'default-src')
      if (elemIdx >= 0) parsed[elemIdx].value = addGuardHash(parsed[elemIdx].value)
      if (scriptIdx >= 0) parsed[scriptIdx].value = addGuardHash(parsed[scriptIdx].value)
      if (elemIdx < 0 && scriptIdx < 0 && defaultIdx >= 0) {
        const defVal = parsed[defaultIdx].value
        if (!allowsInlineWithoutHash(defVal)) {
          parsed.push({ name: 'script-src-elem', value: addGuardHash(defVal) })
        }
      }
      return parsed.map((d) => (d.value ? `${d.name} ${d.value}` : d.name)).join('; ')
    })
    .join(', ')
}

export function hardenFrameHtml(html: string): string {
  const guard = `<script>${disableNetworkApisScript}</script>`
  const clean = html.startsWith('\ufeff') ? html.slice(1) : html
  const doctype = /^(\s*<!doctype[^>]*>)/i.exec(clean)
  return doctype ? doctype[1] + guard + clean.slice(doctype[1].length) : guard + clean
}

const loopbackHosts = new Set(['127.0.0.1', '[::1]', 'localhost'])

export function validExternalUrl(raw: string): string {
  if (typeof raw !== 'string' || !raw || raw.length > 16384 || /[\x00-\x1f\x7f\\]/.test(raw))
    throw Error('This address cannot be opened.')
  const url = URL.parse(raw)
  if (!url || url.username || url.password) throw Error('This address cannot be opened.')
  const allowed =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && loopbackHosts.has(url.hostname.toLowerCase()))
  if (!allowed) throw Error('This address cannot be opened.')
  return url.href
}

export type ExternalDownloadDeps = {
  lookup?: (hostname: string, options: { all: true }) => Promise<{ address: string; family: number }[]>
  request?: (options: RequestOptions, callback: (res: IncomingMessage) => void) => ClientRequest
}

export async function externalDownload(
  url: URL,
  signal: AbortSignal,
  limit = 32 * 1024 * 1024,
  deps: ExternalDownloadDeps = {},
): Promise<Buffer> {
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid download address.')
  const combined = AbortSignal.any([signal, AbortSignal.timeout(30000)])
  combined.throwIfAborted()
  const lookup = deps.lookup ?? dnsLookup
  const reqFn = deps.request ?? httpsRequest
  const addresses = await lookup(url.hostname, { all: true })
  combined.throwIfAborted()
  if (!addresses.length || !addresses.every((a) => publicAddress(a.address)))
    throw Error('Private download address.')
  const target = addresses.find((a) => a.family === 4) ?? addresses[0]
  return new Promise<Buffer>((resolve, reject) => {
    let settled = false
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const req = reqFn(
      {
        protocol: 'https:',
        hostname: target.address,
        port: Number(url.port) || 443,
        servername: url.hostname,
        agent: false,
        method: 'GET',
        path: url.pathname + url.search,
        signal: combined,
        headers: {
          Host: url.host,
          'Accept-Encoding': 'identity',
        },
      },
      (response) => {
        const code = response.statusCode ?? 0
        if (code < 200 || code >= 300) {
          fail(Error('Unexpected download status.'))
          response.destroy()
          return
        }
        const rawLength = response.headers['content-length']
        const declared = typeof rawLength === 'string' ? Number(rawLength) : NaN
        if (Number.isFinite(declared) && declared > limit) {
          fail(Error('Download exceeds size limit.'))
          response.destroy()
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > limit) {
            fail(Error('Download exceeds size limit.'))
            response.destroy()
            return
          }
          chunks.push(chunk)
        })
        response.once('error', (err) => fail(err instanceof Error ? err : Error('Download error.')))
        response.once('end', () => {
          if (settled) return
          settled = true
          resolve(Buffer.concat(chunks))
        })
        response.once('close', () => fail(Error('Download interrupted.')))
      },
    )
    req.once('error', (err) => fail(err instanceof Error ? err : Error('Download error.')))
    req.end()
  })
}
