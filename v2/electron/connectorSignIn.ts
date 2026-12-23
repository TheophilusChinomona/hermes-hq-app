import { randomUUID } from 'node:crypto'
import { BrowserWindow, session } from 'electron'
import { authorizationPage } from './authorizationPage'

// A fresh, unprivileged session for each account switch. No HQ cookies, preload or opener.
export async function connectorSignIn(parent: BrowserWindow | undefined, url: string) {
  if (!parent || parent.isDestroyed()) throw Error('Reopen the connector.')
  const page = authorizationPage(url)
  const isolated = session.fromPartition('connector-' + randomUUID(), { cache: false })
  isolated.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  isolated.setPermissionCheckHandler(() => false)
  isolated.setDevicePermissionHandler(() => false)
  isolated.setDisplayMediaRequestHandler((_request, reply) => reply(null))
  isolated.on('will-download', event => event.preventDefault())
  isolated.webRequest.onBeforeRequest((details, done) => {
    try {
      authorizationPage(details.url)
      done({})
    } catch { done({ cancel: true }) }
  })
  const allowed = (raw: string, isMainFrame: boolean) => {
    if (!isMainFrame && raw === 'about:blank') return true
    try {
      authorizationPage(raw)
      return true
    } catch {
      return false
    }
  }
  const win = new BrowserWindow({ parent, width: 560, height: 740, title: page.host,
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false, disableDialogs: true, spellcheck: false } })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-attach-webview', event => event.preventDefault())
  win.webContents.on('will-navigate', event => { if (!allowed(event.url, true)) event.preventDefault() })
  win.webContents.on('will-redirect', event => { if (!allowed(event.url, event.isMainFrame)) event.preventDefault() })
  win.webContents.on('will-frame-navigate', event => { if (!allowed(event.url, event.isMainFrame)) event.preventDefault() })
  win.on('page-title-updated', event => event.preventDefault())
  win.webContents.on('did-navigate', (_event, address) => {
    try { win.setTitle('Private sign-in · ' + authorizationPage(address).host) } catch { win.destroy() }
  })
  const close = () => { clearTimeout(timer); if (!win.isDestroyed()) win.destroy() }
  const timer = setTimeout(close, 15 * 60000)
  timer.unref?.()
  win.once('closed', () => {
    clearTimeout(timer)
    isolated.webRequest.onBeforeRequest(null)
    void isolated.clearStorageData().catch(() => {})
  })
  void win.loadURL(page.url).catch(() => { if (!win.isDestroyed() && !win.webContents.getURL()) close() })
  return close
}
