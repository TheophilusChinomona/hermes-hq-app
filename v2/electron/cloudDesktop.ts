import { app, BrowserWindow, dialog, session, shell, type Session } from 'electron'
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { cloudAddress, desktopStatus } from './cloudTools'
import { record } from '../src/shared/identity'
import type { CloudAgent } from '../src/shared/cloud'
import { responseBytes } from './gatewayHttp'

// A hosted web desktop authenticates itself. It has no desktop preload,
// no gateway cookies or MCP bearer and no access to other agents' sessions.
const digest = (id: string) => createHash('sha256').update(id).digest('hex')
const directory = (account: string) => join(app.getPath('userData'), 'hosted-desktops', digest(account))
const protectedSites = new WeakSet<Session>()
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
    let problem: string | undefined
    try {
      const status = await fetch(base + '/api/status', {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      })
      const data = record(JSON.parse((await responseBytes(status, 256 * 1024)).toString()))
      if (status.ok) {
        const desktop = desktopStatus(data)
        address = desktop.address ?? address
        problem = desktop.problem
      }
    } catch {
      /* A gateway with a protected status endpoint signs in from its root. */
    }
    signal.throwIfAborted()
    if (problem) throw Error(problem)
    const site = session.fromPath(join(directory(account), digest(agent.id) + '-' + digest(base)))
    site.setPermissionCheckHandler(() => false)
    site.setPermissionRequestHandler((_w, _p, done) => done(false))
    site.setDevicePermissionHandler(() => false)
    site.setDisplayMediaRequestHandler((_request, done) => done(null))
    if (!protectedSites.has(site)) {
      site.on('will-download', (event) => event.preventDefault())
      protectedSites.add(site)
    }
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
    let asking = false
    const external = async (raw: string) => {
      const url = URL.parse(raw)
      if (asking || !url || url.protocol !== 'https:' || url.username || url.password ||
          !win.isFocused() || URL.parse(web.getURL())?.origin !== new URL(address).origin) return
      asking = true
      try {
        const answer = await dialog.showMessageBox(win, {
          message: 'Open this link in your default browser?', detail: url.href,
          buttons: ['Cancel', 'Open link'], defaultId: 0, cancelId: 0,
        })
        if (answer.response === 1 && !win.isDestroyed()) await shell.openExternal(url.href)
      } finally { asking = false }
    }
    web.setWindowOpenHandler(({ url }) => {
      void external(url).catch(() => {})
      return { action: 'deny' }
    })
    web.on('will-attach-webview', (event) => event.preventDefault())
    const allowed = (raw: string) => {
      const url = URL.parse(raw)
      if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return false
      if (url.hostname === 'nousresearch.com' || url.hostname.endsWith('.nousresearch.com')) return true
      const from = URL.parse(web.getURL())
      return !!from && from.protocol === 'https:' && from.hostname !== new URL(address).hostname
    }
    web.on('will-navigate', (event) => {
      if (!allowed(event.url)) {
        event.preventDefault()
        void external(event.url).catch(() => {})
      }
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
      site.flushStorageData()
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
  async close(account?: string, agent?: string) {
    for (const child of this.windows.values()) {
      if (account && account !== child.account) continue
      if (agent && agent !== child.agent) continue
      if (!child.win.isDestroyed()) child.win.destroy()
    }
    // A normal window close keeps the login. Explicit account/agent removal
    // must also purge stores whose windows were closed on a previous launch.
    if (!account) return
    const dir = directory(account)
    const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []
      throw Error('Could not locate the hosted desktop sessions.')
    })
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}-[a-f0-9]{64}$/.test(entry.name)) continue
      if (agent && !entry.name.startsWith(digest(agent) + '-')) continue
      await session.fromPath(join(dir, entry.name)).clearData()
    }
  }
}
