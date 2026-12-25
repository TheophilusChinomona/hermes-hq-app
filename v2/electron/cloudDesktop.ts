import { say } from './dialogText'
import { app, BrowserWindow, dialog, session, shell, type Session } from 'electron'
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { authorizationPage } from './authorizationPage'
import { cloudAddress, desktopStatus } from './cloudTools'
import { record } from '../src/shared/identity'
import type { CloudAgent } from '../src/shared/cloud'
import { responseBytes } from './gatewayHttp'

// A hosted web desktop authenticates itself. It has no desktop preload,
// no gateway cookies or MCP bearer and no access to other agents' sessions.
const digest = (id: string) => createHash('sha256').update(id).digest('hex')
const directory = (account: string) => join(app.getPath('userData'), 'hosted-desktops', digest(account))
/** Owns the desktops opened from a gateway without a Nous Portal sign-in. */
export const gatewayDesktops = 'gateway'
const protectedSites = new WeakSet<Session>()
const authHostPatterns = [
  /^nousresearch\.com$/i,
  /^(?:portal|auth|login|sso|id|accounts|cloud)\.nousresearch\.com$/i,
  /^[a-z0-9-]+\.cloudflareaccess\.com$/i,
  /^accounts\.google\.com$/i,
  /^github\.com$/i,
  /^appleid\.apple\.com$/i,
  /^login\.microsoftonline\.com$/i,
  /^login\.live\.com$/i,
  /^auth\.privy\.io$/i,
  /^[a-z0-9-]+\.auth0\.com$/i,
  /^[a-z0-9-]+\.okta\.com$/i,
  /^[a-z0-9-]+\.clerk\.accounts\.dev$/i,
  /^accounts\.[a-z0-9-]+\.clerk\.com$/i,
  /^api\.workos\.com$/i,
  /^authkit\.[a-z0-9-]+\.workos\.com$/i,
  /^discord\.com$/i,
]
export function validCloudDesktopAddress(base: string, candidate: string) {
  const baseURL = URL.parse(base)
  const normalized = cloudAddress(candidate)
  const target = normalized && URL.parse(normalized)
  if (!baseURL || !target) return false
  if (target.origin === baseURL.origin) return true
  return (
    baseURL.hostname.toLowerCase().endsWith('.agents.nousresearch.com') &&
    /^[a-z0-9-]+\.agents\.nousresearch\.com$/i.test(target.hostname)
  )
}
export function cloudDesktopAllowedNavigation(raw: string, desktopOrigin: string, baseOrigin: string) {
  let page: ReturnType<typeof authorizationPage>
  try {
    page = authorizationPage(raw)
  } catch {
    return false
  }
  const url = new URL(page.url)
  if (url.origin === desktopOrigin || url.origin === baseOrigin) return true
  return authHostPatterns.some((pattern) => pattern.test(url.hostname))
}
export function cloudDesktopAllowedSubframe(raw: string, desktopOrigin: string, baseOrigin: string) {
  if (raw === 'about:blank' || raw === 'about:srcdoc') return true
  if (raw.toLowerCase().startsWith('blob:')) {
    const origin = URL.parse(raw.slice(5))?.origin
    return origin === desktopOrigin || origin === baseOrigin
  }
  return cloudDesktopAllowedNavigation(raw, desktopOrigin, baseOrigin)
}
export function cloudDesktopAllowedRequest(
  details: { url: string; resourceType?: string },
  desktopOrigin: string,
  baseOrigin: string,
) {
  const { url: raw, resourceType } = details
  const lower = raw.toLowerCase()
  if (resourceType === 'mainFrame') return cloudDesktopAllowedNavigation(raw, desktopOrigin, baseOrigin)
  if (resourceType === 'subFrame') return cloudDesktopAllowedSubframe(raw, desktopOrigin, baseOrigin)
  if (lower.startsWith('data:')) return true
  if (lower.startsWith('blob:')) {
    const origin = URL.parse(raw.slice(5))?.origin
    return origin === desktopOrigin || origin === baseOrigin
  }
  if (resourceType === 'webSocket' || lower.startsWith('wss:') || lower.startsWith('ws:')) {
    if (!lower.startsWith('wss:')) return false
    try {
      const checked = new URL(authorizationPage('https:' + raw.slice(4)).url)
      return checked.origin === desktopOrigin || checked.origin === baseOrigin
    } catch {
      return false
    }
  }
  try {
    authorizationPage(raw)
    return true
  } catch {
    return false
  }
}
export class CloudDesktop {
  private windows = new Map<string, { account: string; agent: string; base: string; win: BrowserWindow }>()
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
    const baseOrigin = new URL(base).origin
    let address = baseOrigin + '/'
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
        if (desktop.address) {
          if (validCloudDesktopAddress(base, desktop.address)) address = desktop.address
          else problem = 'This agent returned an unexpected hosted desktop address.'
        } else if (typeof data.webapp_url === 'string' && data.webapp_url.trim()) {
          problem = 'This agent returned an unexpected hosted desktop address.'
        }
        problem = desktop.problem ?? problem
      }
    } catch {
      /* A gateway with a protected status endpoint signs in from its root. */
    }
    signal.throwIfAborted()
    if (problem) throw Error(problem)
    const desktopOrigin = new URL(address).origin
    const site = session.fromPath(join(directory(account), digest(agent.id) + '-' + digest(base)))
    site.setPermissionCheckHandler(() => false)
    site.setPermissionRequestHandler((_w, _p, done) => done(false))
    site.setDevicePermissionHandler(() => false)
    site.setDisplayMediaRequestHandler((_request, done) => done(null))
    site.webRequest.onBeforeRequest((details, done) => {
      done({ cancel: !cloudDesktopAllowedRequest(details, desktopOrigin, baseOrigin) })
    })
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
        webSecurity: true,
        webviewTag: false,
        devTools: false,
        disableDialogs: true,
        spellcheck: false,
      },
    })
    this.windows.set(key, { win, account, agent: agent.id, base })
    win.on('page-title-updated', (event) => event.preventDefault())
    const web = win.webContents
    let asking = false
    const external = async (raw: string) => {
      const url = URL.parse(raw)
      if (asking || !url || url.protocol !== 'https:' || url.username || url.password ||
          !win.isFocused() || URL.parse(web.getURL())?.origin !== desktopOrigin) return
      asking = true
      try {
        const answer = await dialog.showMessageBox(win, {
          message: say('Open this link in your default browser?'), detail: url.href,
          buttons: [say('Cancel'), say('Open link')], defaultId: 0, cancelId: 0,
        })
        if (answer.response === 1 && !win.isDestroyed()) await shell.openExternal(url.href)
      } finally { asking = false }
    }
    web.setWindowOpenHandler(({ url }) => {
      void external(url).catch(() => {})
      return { action: 'deny' }
    })
    web.on('will-attach-webview', (event) => event.preventDefault())
    web.on('will-navigate', (event) => {
      if (!cloudDesktopAllowedNavigation(event.url, desktopOrigin, baseOrigin)) {
        event.preventDefault()
        void external(event.url).catch(() => {})
      }
    })
    web.on('will-redirect', (event) => {
      const ok = event.isMainFrame
        ? cloudDesktopAllowedNavigation(event.url, desktopOrigin, baseOrigin)
        : cloudDesktopAllowedSubframe(event.url, desktopOrigin, baseOrigin)
      if (!ok) event.preventDefault()
    })
    web.on('will-frame-navigate', (event) => {
      const ok = event.isMainFrame
        ? cloudDesktopAllowedNavigation(event.url, desktopOrigin, baseOrigin)
        : cloudDesktopAllowedSubframe(event.url, desktopOrigin, baseOrigin)
      if (!ok) event.preventDefault()
    })
    const cancel = () => {
      if (!win.isDestroyed()) win.destroy()
    }
    signal.addEventListener('abort', cancel, { once: true })
    win.once('closed', () => {
      if (this.windows.get(key)?.win === win) this.windows.delete(key)
      site.webRequest.onBeforeRequest(null)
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
  /** Forgets one agent's hosted Desktop sign-in, whichever way it was opened. */
  async signOut(address: string, account?: string) {
    const base = cloudAddress(address)
    if (!base) throw Error('This agent has no hosted desktop address.')
    for (const owner of [gatewayDesktops, ...(account ? [account] : [])]) await this.close(owner, undefined, base)
  }
  async close(account?: string, agent?: string, base?: string) {
    for (const child of this.windows.values()) {
      if (account && account !== child.account) continue
      if (agent && agent !== child.agent) continue
      if (base && base !== child.base) continue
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
      if (base && !entry.name.endsWith('-' + digest(base))) continue
      await session.fromPath(join(dir, entry.name)).clearData()
    }
  }
}
