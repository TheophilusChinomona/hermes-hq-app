import WebSocket from 'ws'
import { openClawAddress } from '../../src/shared/openClaw'
import { proxiedTlsConnection } from '../networkProxy'
import { pinnedConnection } from '../openClawTrust'
import { type Page } from './page'

export function streamUrl(base: string, raw: string) {
  if (!raw || raw.length > 16384 || /[\s\\\x00-\x1f\x7f#]/.test(raw) || raw.startsWith('//')) return
  const origin = new URL(openClawAddress(base))
  const absolute = /^(?:https?|wss?):\/\//i.test(raw)
  if (!absolute && /^[a-z][\w.+-]*:/i.test(raw)) return
  const url = URL.parse(
    absolute ? raw.replace(/^http/i, 'ws') : origin.href.replace(/\/$/, '') + '/' + raw.replace(/^\//, ''),
  )
  if (
    !url ||
    url.username ||
    url.password ||
    url.origin !== origin.origin ||
    url.protocol !== origin.protocol
  )
    return
  return url
}
export function observerUrl(base: string, raw: string) {
  if (!raw.startsWith('/desktop/observe?')) return
  const url = streamUrl(base, raw)
  if (!url || url.searchParams.size !== 1 || !url.searchParams.get('token')?.trim()) return
  return url
}
export function socket(p: Page, url: URL, maxPayload: number) {
  const base = p.host.gateway?.()
  if (
    !base ||
    p.signal.aborted ||
    !p.writable() ||
    !p.wire.valid() ||
    streamUrl(base, url.href)?.href !== url.href
  )
    throw Error('Reconnect to this gateway before opening a live stream.')
  const pin = p.host.fingerprint?.()
  const createConnection = pin ? pinnedConnection(base, pin, p.signal) : proxiedTlsConnection(url.href, p.signal)
  const ws = new WebSocket(url, {
    ...(createConnection ? { createConnection } : {}),
    // streamUrl already holds the address to this gateway.
    headers: p.host.headers?.() ?? {},
    maxPayload,
    perMessageDeflate: false,
    followRedirects: false,
    handshakeTimeout: 15000,
  })
  const close = () => ws.terminate()
  p.signal.addEventListener('abort', close, { once: true })
  ws.on('error', () => {
    if (ws.readyState !== WebSocket.CLOSED) ws.terminate()
  })
  ws.once('close', () => p.signal.removeEventListener('abort', close))
  return ws
}
export function buffer(data: WebSocket.RawData) {
  return Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)
}
