import { integer, label, numberField, parts, rows, safe, text, textField, type Data } from './fields'
import { resolvePortal, webBase } from './frames'
import { row, type Page } from './page'

const local = (url: URL) => ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname.toLowerCase())

/** Keep the gateway's authenticated URL out of renderer state and external navigation. */
export function publicPortalURL(d: Data, gateway?: string) {
  const raw = label(d, 'publicUrl', 'url')
  if (!raw || raw.length > 16384 || /[\\\x00-\x1f\x7f]/.test(raw)) return
  const base = gateway ? new URL(webBase(gateway)) : undefined
  const url = URL.parse(raw, base)
  if (!url || url.username || url.password) return
  const allowed =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && local(url) && (!base || (base.protocol === 'http:' && local(base))))
  if (!allowed) return
  url.hash = ''
  url.search = ''
  if (safe(url.href) !== url.href) return
  return url.href
}
function entry(p: Page, d: Data) {
  const id = text(d.id)
  const title = label(d, 'title', 'id')
  const gateway = p.host.gateway?.()
  const address = publicPortalURL(d, gateway)
  const originMatches = (item: Data, auth: URL) => {
    if (!text(item.publicUrl)) return true
    const pub = publicPortalURL({ publicUrl: item.publicUrl }, gateway)
    return !!pub && new URL(pub).origin === auth.origin
  }
  const resolved = gateway && text(d.tokenQuery) && resolvePortal(gateway, d.url)
  const authenticated = resolved && originMatches(d, resolved) ? resolved : undefined
  const verify = async () => {
    const results = rows((await p.call('portal.list')).portals).filter((item) => item.id === id)
    const item = results[0]
    if (
      results.length !== 1 ||
      item.port !== d.port ||
      item.path !== d.path ||
      item.title !== d.title ||
      publicPortalURL(item, gateway) !== address
    )
      throw Error('This portal changed. Refresh the list.')
    return item
  }
  return row(
    title,
    parts(
      'Port ' + d.port,
      d.listenPort ? 'Listening on ' + d.listenPort : '',
      d.description,
      address,
      !authenticated
        ? 'Private preview unavailable'
        : !p.can('portal.list', 'write')
          ? 'Write access required to preview'
          : '',
    ),
    !!authenticated &&
      !!p.host.view &&
      p.edit(
        'Preview portal',
        'portal.list',
        [],
        'Open ' +
          title +
          ' on ' +
          authenticated.host +
          ' in an isolated gateway window. The private address stays in HQ Bot.',
        async () => {
          const current = await verify()
          const next = text(current.tokenQuery) && resolvePortal(gateway!, current.url)
          if (
            !next ||
            !originMatches(current, next) ||
            next.origin !== authenticated.origin ||
            next.pathname !== authenticated.pathname
          )
            throw Error('Refresh to get the latest private portal address.')
          p.assert('portal.list', 'write')
          await p.host.view!(next.href, safe(title, 90), true)
          return 'Portal opened.'
        },
        { grant: 'write' },
      ),
    !!address &&
      p.edit(
        'Open public address',
        'portal.list',
        [],
        'Open ' + address + ' in your default browser without the portal token.',
        async () => {
          await p.host.open(address)
          return 'Public address opened.'
        },
        { grant: 'write' },
      ),
    !!address &&
      p.host.copy &&
      p.edit(
        'Copy address',
        'portal.list',
        [],
        'Copy the public address without any query parameters or tokens.',
        async () => {
          await p.host.copy!(address)
          return 'Public address copied.'
        },
        { grant: 'write' },
      ),
    p.edit(
      'Close portal',
      'portal.close',
      [],
      'Stop sharing ' + title + ' on port ' + d.port + '. Anyone using this portal will lose access.',
      async () => {
        await verify()
        await p.call('portal.close', { id }, 'write')
        return 'Portal closed.'
      },
      { grant: 'write', danger: true },
    ),
  )
}
export async function portals(p: Page) {
  p.watch('portal.changed')
  const items = rows((await p.call('portal.list')).portals).filter((d) => text(d.id))
  const create = p.operation(
    'Open portal',
    'portal.open',
    [
      numberField('port', 'Local port', 3000),
      textField('title', 'Title', '', true),
      textField('path', 'Path', '/', true),
    ],
    'Share a local service through the gateway. Make sure the service is safe for others with portal access to use.',
    (v) => {
      if (v.path && (!/^\/(?!\/)/.test(v.path) || /[\\?#\x00-\x1f]/.test(v.path)))
        throw Error('Enter a path starting with a single slash and no query parameters.')
      return {
        port: integer(v.port, 1, 65535),
        ...(v.title ? { title: v.title } : {}),
        ...(v.path.length > 1 ? { path: v.path } : {}),
      }
    },
    { grant: 'write', sensitive: true, done: 'Portal created.' },
  )
  if (create) p.group('Share a service', [row('New portal', 'Use a port on the gateway machine.', create)])
  p.group('Open portals', items.length ? items.map((d) => entry(p, d)) : [row('No open portals')])
}
