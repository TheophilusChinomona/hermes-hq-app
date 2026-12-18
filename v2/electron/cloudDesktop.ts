import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { cloudAddress } from './cloudTools'
import { record } from '../src/shared/identity'
import type { CloudAgent } from '../src/shared/cloud'
import { responseBytes } from './gatewayHttp'

// A hosted web desktop authenticates itself. It has no desktop preload,
// no gateway cookies or MCP bearer and no access to other agents' sessions.
export class CloudDesktop {
  private windows = new Map<string, { account: string; agent: string; win: BrowserWindow }>()
  async open(agent: CloudAgent, account: string, signal: AbortSignal) {
    const base = cloudAddress(agent.address)
    if (!base) throw Error('This agent has no hosted desktop address.')
    const key = JSON.stringify([account, agent.id, base])
    const previous = this.windows.get(key)?.win
    if (previous && !previous.isDestroyed()) {
      previous.show()
      previous.focus()
      return
    }
    let address = new URL(base).origin + '/'
    try {
      const status = await fetch(base + '/api/status', {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      })
      const data = record(JSON.parse((await responseBytes(status, 256 * 1024)).toString()))
      address = cloudAddress(data.webapp_url) ?? address
    } catch {
      /* A gateway with a protected status endpoint signs in from its root. */
    }
    signal.throwIfAborted()
    const site = session.fromPartition('cloud-desktop-' + randomUUID())
    site.setPermissionCheckHandler(() => false)
    site.setPermissionRequestHandler((_w, _p, done) => done(false))
    site.setDevicePermissionHandler(() => false)
    site.setDisplayMediaRequestHandler((_request, done) => done(null))
    site.on('will-download', (event) => event.preventDefault())
    const win = new BrowserWindow({
      title: agent.name + ' · Hermes Cloud',
      width: 1170,
      height: 820,
      minWidth: 500,
      minHeight: 480,
      show: false,
      webPreferences: {
        session: site,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        disableDialogs: true,
      },
    })
    this.windows.set(key, { win, account, agent: agent.id })
    win.on('page-title-updated', (event) => event.preventDefault())
    const web = win.webContents
    web.setWindowOpenHandler(() => ({ action: 'deny' }))
    web.on('will-attach-webview', (event) => event.preventDefault())
    const allowed = (raw: string) => {
      const url = URL.parse(raw)
      if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return false
      if (url.hostname === 'nousresearch.com' || url.hostname.endsWith('.nousresearch.com')) return true
      const from = URL.parse(web.getURL())
      return !!from && from.protocol === 'https:' && from.hostname !== new URL(address).hostname
    }
    web.on('will-navigate', (event) => {
      if (!allowed(event.url)) event.preventDefault()
    })
    web.on('will-redirect', (event) => {
      if (event.isMainFrame && !allowed(event.url)) event.preventDefault()
    })
    const cancel = () => {
      if (!win.isDestroyed()) win.destroy()
    }
    signal.addEventListener('abort', cancel, { once: true })
    win.once('closed', () => {
      if (this.windows.get(key)?.win === win) this.windows.delete(key)
      void site.clearData().catch(() => {})
      void site.closeAllConnections().catch(() => {})
    })
    try {
      await win.loadURL(address)
      if (!win.isDestroyed()) win.show()
    } catch {
      cancel()
      throw Error('Could not open the hosted desktop. Check the agent status.')
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  close(account?: string, agent?: string) {
    for (const child of this.windows.values()) {
      if (account && account !== child.account) continue
      if (agent && agent !== child.agent) continue
      if (!child.win.isDestroyed()) child.win.destroy()
    }
  }
}
