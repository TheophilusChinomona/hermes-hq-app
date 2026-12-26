import { macOrWindows } from '../src/shared/computer'
import { say } from './dialogText'
import { BrowserWindow, dialog, nativeTheme, systemPreferences, type WebContents } from 'electron'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { guardFrames } from './inlinePage'
import { titleAction } from './desktopMenu'

import {
  isViewer,
  type ViewerKind,
  type UtilityLaunch,
  type UtilityCommand,
  type UtilityIntent,
} from '../src/shared/utilityWindows'

export function publishWindowVisibility(win: BrowserWindow) {
  const web = win.webContents
  let previous: boolean | undefined
  const present = (visible: boolean) => {
    if (previous === visible || web.isDestroyed()) return
    previous = visible
    web.send('hq:viewer-visible', visible)
  }
  const reconcile = () => {
    if (!win.isDestroyed()) present(win.isVisible() && !win.isMinimized())
  }
  win.on('hide', () => present(false))
  win.on('minimize', () => present(false))
  win.on('show', () => present(true))
  win.on('restore', () => present(true))
  win.on('focus', () => { if (!win.isMinimized()) present(true) })
  web.on('did-finish-load', () => {
    // A new window is intentionally created hidden. did-finish-load can
    // precede its first show, and macOS can omit the initial show event.
    // On reload, replay the last explicit transition to the new preload.
    if (previous !== undefined && !web.isDestroyed()) web.send('hq:viewer-visible', previous)
  })
  // A native order-out can omit both hide and renderer visibilitychange.
  // This local check sends no IPC unless the state actually changed.
  const fallback = setInterval(reconcile, 10_000)
  fallback.unref()
  win.once('closed', () => clearInterval(fallback))
  return () => present(true)
}

/** What a separate window shows too, beyond the packets its own views ask for. */
export function reachesUtilities(event: import('../src/shared/types').DesktopEvent) {
  switch (event.kind) {
    case 'refresh': return !!event.tasks
    case 'clawChange': case 'clawProgress': case 'remoteTasks': case 'serviceChanged': case 'gatewaySwitching':
    case 'attachmentLimit': case 'hardware': case 'macPushChanged': case 'guideBookmark':
    case 'hermesUpdates': case 'addOns': case 'browserActivity':
    // Tool rules can be open in the separate Settings window.
    case 'userDeviceChanged': return true
    default: return false
  }
}

type Child = { win: BrowserWindow; view: UtilityLaunch; dirty: boolean; tools: Set<string>; closing?: boolean }
const titles = {
  settings: 'Settings',
  tasks: 'Tasks',
  file: 'File viewer',
  screen: 'View screen',
  watchBrowser: 'Watch browser',
}

// All views use this account's existing services, partition and app origin.
// No session listeners, auth bootstrap, second copy of the chat or draft store.
export class UtilityWindows {
  private children = new Map<WebContents, Child>()
  constructor(
    private owner: () => BrowserWindow | null,
    private index: string,
    private deliver: (intent: UtilityIntent) => void,
    private release: (kind: ViewerKind, tools: Set<string>, stillOpen?: boolean) => void,
  ) {}
  has(sender: WebContents) {
    return this.children.has(sender)
  }
  focused() {
    for (const { win } of this.children.values()) if (!win.isDestroyed() && win.isFocused()) return win
  }
  send(event: import('../src/shared/types').DesktopEvent) {
    for (const { win } of this.children.values())
      if (!win.isDestroyed()) win.webContents.send('hq:event', event)
  }
  // Settings can own a terminal or a live OpenClaw page. Each view filters
  // packets by its own session.
  settings(channel: 'hq:terminal' | 'hq:claw-live', packet: unknown) {
    for (const { win, view } of this.children.values())
      if (view.kind === 'settings' && !win.isDestroyed()) win.webContents.send(channel, packet)
  }
  private viewer(kind: ViewerKind) {
    for (const item of this.children.values())
      if (item.view.kind === kind && !item.closing && !item.win.isDestroyed()) return item
  }
  // Packets are only sent to the owning view. The parent is the fallback
  // when the OS did not grant us a window.
  /** The person has this viewer in front of them. */
  watching(kind: ViewerKind, profile: string) {
    const child = this.viewer(kind)
    return child?.view.profile === profile && child.win.isVisible() && child.win.isFocused()
  }
  route(kind: ViewerKind, channel: 'hq:screen' | 'hq:event', packet: unknown) {
    const target = this.viewer(kind)
    if (!target) return false
    if (!target.win.webContents.isDestroyed()) target.win.webContents.send(channel, packet)
    return true
  }
  ownsViewer(kind: ViewerKind, sender: WebContents, profile?: string) {
    const child = this.viewer(kind)
    if (!child) return this.owner()?.webContents === sender
    return child.win.webContents === sender && (!profile || child.view.profile === profile)
  }
  live(sender: WebContents, token: string, active: boolean) {
    const child = this.children.get(sender)
    if (!child || !isViewer(child.view.kind)) return
    if (active) child.tools.add(token)
    else child.tools.delete(token)
  }
  closeViewers(profile?: string) {
    for (const child of this.children.values()) {
      const { win, view } = child
      if (isViewer(view.kind) && (!profile || view.profile === profile) && !win.isDestroyed()) {
        child.closing = true
        win.destroy()
      }
    }
  }
  canClose(parent: BrowserWindow) {
    if (![...this.children.values()].some((c) => c.dirty)) return true
    return this.confirm(parent, 'Close all windows for this gateway?')
  }
  // The whole app is quitting and the person already chose to discard these.
  discard() {
    for (const child of this.children.values()) child.dirty = false
  }
  private confirm(win: BrowserWindow, message: string) {
    return (
      dialog.showMessageBoxSync(win, {
        type: 'question',
        message: say(message),
        detail: say('Unsaved changes in the separate windows will be discarded.'),
        buttons: [say('Keep editing'), say('Discard changes')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }) === 1
    )
  }
  close() {
    for (const child of this.children.values()) {
      child.closing = true
      if (!child.win.isDestroyed()) child.win.destroy()
    }
    this.children.clear()
  }
  async command(sender: WebContents, q: UtilityCommand) {
    const owner = this.owner()
    if (!owner || owner.isDestroyed() || !(macOrWindows(process.platform) || process.platform === 'linux'))
      throw Error('Open a gateway window first.')
    if (q.action === 'titleDoubleClick') {
      if (sender !== owner.webContents || owner.isFullScreen()) return
      if (process.platform === 'linux') {
        if (owner.isMaximizable()) {
          if (owner.isMaximized()) owner.unmaximize()
          else owner.maximize()
        }
        return
      }
      if (process.platform !== 'darwin') return
      const preference = systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string')
      const action = titleAction(
        preference,
        !preference && systemPreferences.getUserDefault('AppleMiniaturizeOnDoubleClick', 'boolean'),
      )
      if (action === 'minimize' && owner.isMinimizable()) owner.minimize()
      if (action === 'zoom' && owner.isMaximizable()) {
        if (owner.isMaximized()) owner.unmaximize()
        else owner.maximize()
      }
      return
    }
    const child = this.children.get(sender)
    if (q.action === 'open') {
      if (
        sender !== owner.webContents ||
        !Object.hasOwn(titles, q.view.kind) ||
        !q.view.bots.some((b) => b.id === q.view.profile)
      )
        throw Error('Reopen this view from its gateway.')
      return this.open(owner, q.view)
    }
    if (!child) throw Error('Reopen this window.')
    switch (q.action) {
      case 'ready':
        return child.view
      case 'protect':
        child.dirty = q.dirty === true
        return
      case 'close':
        child.win.close()
        return
      case 'focusOwner':
        if (!['tasksChanged', 'preferences', 'planTaken'].includes(q.intent.type)) {
          if (owner.isMinimized()) owner.restore()
          owner.show()
          owner.focus()
        }
        this.deliver(q.intent)
    }
  }
  private async open(owner: BrowserWindow, view: UtilityLaunch) {
    const prior = [...this.children.values()].find(
      ({ view: open, win }) =>
        !win.isDestroyed() &&
        open.kind === view.kind &&
        (view.kind !== 'file' ||
          (open.kind === 'file' &&
            open.profile === view.profile &&
            open.preview.id === view.preview.id &&
            open.preview.path === view.preview.path &&
            open.viewer.sid === view.viewer.sid)),
    )
    const viewer = isViewer(view.kind)
    if (
      prior &&
      viewer &&
      (prior.view.profile !== view.profile ||
        (view.kind === 'watchBrowser' &&
          prior.view.kind === 'watchBrowser' &&
          (prior.view.chatOnly !== view.chatOnly || (view.chatOnly && prior.view.sid !== view.sid))))
    ) {
      prior.closing = true
      prior.win.destroy()
    }
    if (prior && !prior.closing && !prior.win.isDestroyed()) {
      if (prior.win.isMinimized()) prior.win.restore()
      prior.win.show()
      prior.win.focus()
      return
    }
    const openCount = [...this.children.values()].filter((c) => !c.closing && !c.win.isDestroyed()).length
    if (openCount >= 12) throw Error('Close another window first.')
    const main = owner.getNormalBounds()
    const bot = view.bots.find((b) => b.id === view.profile)
    const title =
      view.kind === 'file' ? view.preview.name : say(titles[view.kind]) + (viewer ? ' · ' + bot?.name : '')
    const win = new BrowserWindow({
      title: title + ' · ' + owner.title,
      width: viewer ? main.width : view.kind === 'settings' ? 1010 : 900,
      height: viewer ? main.height : 800,
      minWidth: 520,
      minHeight: 500,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#121212' : '#ffffff',
      webPreferences: {
        session: owner.webContents.session,
        preload: join(__dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Runs the preload in frames too, where it only removes WebRTC.
        nodeIntegrationInSubFrames: true,
        webviewTag: false,
        disableDialogs: true,
        additionalArguments: ['--hq-utility=' + view.kind],
      },
    })
    const web = win.webContents,
      child = { win, view, dirty: false, tools: new Set<string>() }
    this.children.set(web, child)
    const presented = publishWindowVisibility(win)
    const indexURL = pathToFileURL(resolve(this.index)).href
    web.setWindowOpenHandler(() => ({ action: 'deny' }))
    web.on('will-navigate', (e) => e.preventDefault())
    web.on('will-redirect', (e) => e.preventDefault())
    web.on('will-frame-navigate', (event) => {
      if (event.isMainFrame) {
        if (event.url !== indexURL) event.preventDefault()
      } else guardFrames(event)
    })
    web.on('will-attach-webview', (e) => e.preventDefault())
    win.on('page-title-updated', (e) => e.preventDefault())
    win.on('close', (e) => {
      if (child.dirty && !this.confirm(win, 'Discard changes and close this window?')) e.preventDefault()
    })
    win.once('closed', () => {
      if (!this.children.delete(web)) return
      if (isViewer(view.kind)) this.release(view.kind, child.tools, Boolean(this.viewer(view.kind)))
    })
    if (viewer)
      web.on('render-process-gone', () => {
        if (!win.isDestroyed()) win.destroy()
      })
    win.on('focus', () => {
      if (owner.isDestroyed()) win.destroy()
    })
    try {
      let timer: ReturnType<typeof setTimeout> | undefined
      const ready = new Promise<void>((resolve) => {
        const done = () => {
          if (timer) clearTimeout(timer)
          win.removeListener('ready-to-show', done)
          win.removeListener('closed', done)
          resolve()
        }
        if (win.isDestroyed()) return resolve()
        win.once('ready-to-show', done)
        win.once('closed', done)
        timer = setTimeout(done, 1500)
      })
      await win.loadFile(this.index)
      if (!win.isDestroyed()) await ready
      if (win.isDestroyed()) throw Error()
      win.show()
      presented()
      win.focus()
    } catch {
      if (!win.isDestroyed()) win.destroy()
      throw Error('Could not open this window.')
    }
  }
}
