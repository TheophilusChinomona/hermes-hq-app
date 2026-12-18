import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BrowserWindow, session } from 'electron'
import { dashboardOrigin, dashboardRoot, dashboardRoute, type DashboardPage } from './dashboard'
import { GatewayHttpError, type dashboardTransport } from './gatewayHttp'
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')
const content = (value: BodyInit | null, type: string, status = 200) =>
  new Response(value, {
    status,
    headers: {
      'Content-Type': type,
      'Content-Security-Policy': policy,
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy':
        'camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), payment=()',
    },
  })
const failure = (code = 403) =>
  content(
    JSON.stringify({
      detail: code === 403 ? 'Unavailable in this page.' : 'Check this plugin on the gateway.',
    }),
    'application/json',
    code,
  )
const file = (name: string) => readFile(join(__dirname, name), 'utf8')
async function shell(page: DashboardPage, profile: string, dark: boolean) {
  const assets = dashboardRoot(page.name, profile)
  return `<!doctype html><html lang="en" data-theme="${dark ? 'dark' : 'light'}"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1"><title>Plugin page</title>
 <link rel="stylesheet" href="/tokens.css">
 <style type="text/tailwindcss">${await file('dashboard.css')}</style>
 <script src="/styles.js"></script>
 ${page.css ? '<link rel="stylesheet" href="' + assets + page.css + '">' : ''}
 <script defer src="/page.js"></script><script defer src="/host.js"></script>
 <script defer src="${assets + page.entry}"></script>
 </head><body><p id="status" role="status">Loading plugin…</p><main id="root"></main></body></html>`
}
function mime(path: string) {
  if (/\.m?js$/.test(path)) return 'text/javascript'
  if (/\.css$/.test(path)) return 'text/css'
  const types: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    gif: 'image/gif',
    json: 'application/json',
    woff2: 'font/woff2',
    woff: 'font/woff',
  }
  const suffix = path.split('.').at(-1) ?? ''
  return Object.hasOwn(types, suffix) ? types[suffix] : 'application/octet-stream'
}
async function parseBody(r: Request) {
  if (!r.body) return
  const bytes = await r.arrayBuffer()
  if (!bytes.byteLength) return
  if (bytes.byteLength > 2 * 1024 * 1024) throw Error('Too large.')
  return JSON.parse(new TextDecoder().decode(bytes))
}
export class DashboardWindows {
  private windows = new Map<string, BrowserWindow>()
  constructor(
    private request: ReturnType<typeof dashboardTransport>,
    private readOnly: () => boolean,
    private parent: () => BrowserWindow | undefined,
  ) {}
  clear() {
    for (const w of this.windows.values()) if (!w.isDestroyed()) w.destroy()
    this.windows.clear()
  }
  open = async (profile: string, page: DashboardPage, dark: boolean, current: () => boolean) => {
    const locked = this.readOnly()
    const existing = this.windows.get(page.revision)
    if (existing && !existing.isDestroyed()) {
      existing.show()
      existing.focus()
      return
    }
    const parent = this.parent()
    if (!parent || parent.isDestroyed() || !current()) throw Error('Reopen this plugin from its Bot.')
    const isolated = session.fromPartition('dashboard-' + randomUUID(), { cache: false })
    isolated.setPermissionRequestHandler((_c, _p, done) => done(false))
    isolated.setPermissionCheckHandler(() => false)
    isolated.setDevicePermissionHandler(() => false)
    isolated.setDisplayMediaRequestHandler((_r, done) => done(null))
    isolated.on('will-download', (e) => e.preventDefault())
    isolated.webRequest.onBeforeRequest((d, done) =>
      done({ cancel: !d.url.startsWith(dashboardOrigin + '/') || d.resourceType === 'subFrame' }),
    )
    const title = page.label + ' · @' + profile + (locked ? ' · Read-only' : '') + ' · HQ Bot'
    const w = new BrowserWindow({
      parent,
      show: false,
      title,
      width: 920,
      height: 730,
      minWidth: 420,
      minHeight: 390,
      webPreferences: {
        session: isolated,
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        webviewTag: false,
        devTools: false,
        disableDialogs: true,
        spellcheck: false,
      },
    })
    this.windows.set(page.revision, w)
    const valid = () => !w.isDestroyed() && this.readOnly() === locked && current()
    isolated.protocol.handle('hq-plugin', async (r) => {
      try {
        if (!valid()) return failure()
        const url = new URL(r.url)
        if (url.host !== 'page' || url.protocol !== 'hq-plugin:') return failure()
        if (r.method === 'GET') {
          switch (url.pathname) {
            case '/':
              return content(await shell(page, profile, dark), 'text/html; charset=utf-8')
            case '/tokens.css':
              return content(await file('dashboard-tokens.css'), 'text/css')
            case '/host.js':
              return content(await file('dashboard.js'), 'text/javascript')
            case '/styles.js':
              return content(await file('dashboard-styles.js'), 'text/javascript')
            case '/page.js':
              return content(
                'window.__HQ_PAGE__=' +
                  JSON.stringify({ name: page.name, label: page.label, profile, readOnly: locked }) +
                  ';',
                'text/javascript',
              )
          }
        }
        const q = dashboardRoute(url, r.method, page, profile, locked, await parseBody(r))
        if (!q || !valid()) return failure()
        const result = await this.request(q)
        if (!valid()) return failure()
        const type =
          q.kind === 'asset'
            ? mime(q.request.path)
            : /^image\/(png|jpeg|webp|gif)$/.test(result.type)
              ? result.type
              : 'application/json'
        return content(result.status === 204 ? null : new Uint8Array(result.data), type, result.status)
      } catch (e) {
        return failure(
          e instanceof GatewayHttpError && [400, 401, 403, 404, 409, 422, 429].includes(e.status)
            ? e.status
            : 502,
        )
      }
    })
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.webContents.on('will-redirect', (e) => e.preventDefault())
    w.webContents.on('will-attach-webview', (e) => e.preventDefault())
    w.on('page-title-updated', (e) => e.preventDefault())
    w.once('closed', () => {
      if (this.windows.get(page.revision) === w) this.windows.delete(page.revision)
      isolated.protocol.unhandle('hq-plugin')
      isolated.webRequest.onBeforeRequest(null)
      void isolated.clearStorageData().catch(() => {})
    })
    try {
      await w.loadURL(dashboardOrigin + '/')
      if (!valid()) throw Error()
      w.show()
    } catch {
      if (!w.isDestroyed()) w.destroy()
      throw Error('Could not open the plugin window. Check the Bot and retry.')
    }
  }
}
