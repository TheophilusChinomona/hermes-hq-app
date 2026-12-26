import { spawn } from 'node:child_process'
import { isIPv4 } from 'node:net'
import type { NearbyClaw } from '../src/shared/gateways'
import { localServices } from './localServices'
import { openClawAddress } from '../src/shared/openClaw'

const service = '_openclaw-gw._tcp'
function privateV4(host: string) {
  if (!isIPv4(host)) return false
  const [a, b] = host.split('.').map(Number)
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}
function validName(host: string) {
  return host.length <= 253 && host.split('.').every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))
}
export function advertisedClaw(name: string, txt: Record<string, string>): NearbyClaw | undefined {
  const port = txt.gatewayPort
  if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535) return
  const tail = txt.tailnetDns?.toLowerCase().replace(/\.$/, '')
  const host = tail || txt.lanHost?.toLowerCase().replace(/\.$/, '')
  if (!host || !validName(host)) return
  if (tail ? !host.endsWith('.ts.net') : !host.endsWith('.local') && !privateV4(host)) return
  const secure = !!tail || /^(true|1)$/i.test(txt.gatewayTls)
  const title = (txt.displayName || name)
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, 64)
  return {
    name: title || host,
    host,
    port: +port,
    // Sign-in warns before it uses the unencrypted address.
    address: openClawAddress((secure ? 'wss://' : 'ws://') + host + ':' + port),
  }
}
function browse(args: string[], timeout: number, signal: AbortSignal) {
  return new Promise<string>((resolve) => {
    if (signal.aborted) return resolve('')
    const child = spawn('/usr/bin/dns-sd', args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { LANG: 'C', PATH: '/usr/bin:/bin' },
    })
    let output = '',
      finished = false
    const done = () => {
      if (finished) return
      finished = true
      signal.removeEventListener('abort', done)
      clearTimeout(timer)
      child.kill()
      resolve(output)
    }
    const timer = setTimeout(done, timeout)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data) => {
      if (output.length < 32768) output += data
    })
    child.on('error', done)
    child.on('close', done)
    signal.addEventListener('abort', done, { once: true })
  })
}
const once = (entries: (NearbyClaw | undefined)[]) => [
  ...new Map(entries.flatMap((row) => (row ? [[row.host + ':' + row.port, row] as const] : []))).values(),
]
export async function discoverOpenClaw(signal: AbortSignal) {
  if (process.platform === 'win32' || process.platform === 'linux') {
    const found = await localServices(service + '.local', signal)
    signal.throwIfAborted()
    return once(found.map(({ name, fields }) => advertisedClaw(name, fields)))
  }
  if (process.platform !== 'darwin') return []
  const output = await browse(['-B', service, 'local.'], 2600, signal)
  const names = new Set<string>()
  for (const line of output.split('\n')) {
    const match = /\b(Add|Rmv)\s+\d+\s+\d+\s+local\.\s+_openclaw-gw\._tcp\.?\s+(.+)$/i.exec(line.trim())
    const name = match?.[2]?.trim()
    if (!match || !name || name.length > 100 || /^[-.]/.test(name) || /[\x00-\x1f\x7f]/.test(name)) continue
    if (match[1] === 'Rmv') names.delete(name)
    else names.add(name)
  }
  const entries = await Promise.all(
    [...names].slice(0, 12).map(async (name) => {
      const text = await browse(['-L', name, service, 'local.'], 1800, signal)
      const fields: Record<string, string> = {}
      for (const m of text.matchAll(
        /(?:^|\s)(gatewayPort|gatewayTls|lanHost|tailnetDns|displayName)=((?:\\ |[^\s])*)/g,
      ))
        fields[m[1]] = m[2].replaceAll('\\ ', ' ')
      return advertisedClaw(name, fields)
    }),
  )
  signal.throwIfAborted()
  return once(entries)
}
