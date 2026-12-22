import { openClawAddress } from '../../src/shared/openClaw'
import { text } from './fields'
import type { Page } from './page'
export const webBase = (base: string) => openClawAddress(base).replace(/^ws/, 'http')
// The gateway's own web page. Follow the advertised address, unless it names a
// loopback this computer cannot reach. Never carry a login, query or token.
export function controlUi(base: string, advertised?: unknown) {
  const local = (url: URL) => ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  const page = new URL(webBase(base))
  const raw = text(advertised)
  const given = raw && raw.length <= 2048 && !/[\x00-\x1f\x7f\\]/.test(raw) ? URL.parse(raw, page) : null
  if (given && /^(https?|wss?):$/.test(given.protocol)) {
    if (local(given) && !local(page)) page.pathname = given.pathname
    // Plain HTTP stays on this computer.
    else if (/^(https|wss):$/.test(given.protocol) || local(given)) {
      page.href = given.href.replace(/^ws/, 'http')
    }
  }
  page.username = page.password = page.search = page.hash = ''
  return page.href
}
export function resolveFrame(base: string, value: unknown) {
  const raw = text(value)
  if (!raw || raw.length > 16384 || /[\x00-\x1f\x7f\\]/.test(raw)) return
  const gateway = new URL(webBase(base))
  const target = URL.parse(raw, gateway)
  if (
    !target ||
    target.username ||
    target.password ||
    target.origin !== gateway.origin ||
    !['http:', 'https:'].includes(target.protocol)
  )
    return
  return target
}
// A portal listens on its own origin, beside its gateway or on a separate domain.
// Only follow the address the signed-in gateway returned. Its token needs HTTPS outside this Mac.
export function resolvePortal(base: string, value: unknown) {
  const raw = text(value)
  if (!raw || raw.length > 16384 || /[\x00-\x1f\x7f\\]/.test(raw)) return
  const gateway = new URL(webBase(base))
  const target = URL.parse(raw, gateway)
  const local = (url: URL) => ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (!target || target.username || target.password) return
  if (target.protocol === 'https:') return target
  if (target.protocol === 'http:' && gateway.protocol === 'http:' && local(gateway) && local(target)) return target
}
export function frameLink(p: Page, method: string, value: unknown, title: string, button = 'Open page') {
  if (!p.host.gateway || !p.host.view) return
  const url = resolveFrame(p.host.gateway(), value)
  if (!url) return
  return p.edit(
    button,
    method,
    [],
    'Open ' + title + ' in an isolated window on ' + url.host + '. The gateway may ask you to sign in.',
    async () => {
      await p.host.view!(url.href, title)
      return 'Opened ' + title + '.'
    },
    { grant: 'write' },
  )
}
