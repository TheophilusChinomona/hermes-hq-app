import { say } from './dialogText'
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { TileWindowEvent, WindowRequest } from '../src/shared/tileWindow'

export function allowedTileRequest(raw: string, rootDir: string) {
  const url = URL.parse(raw)
  if (!url || url.protocol !== 'file:') return false
  try {
    const filePath = resolve(fileURLToPath(url))
    const root = resolve(rootDir)
    return filePath === root || filePath.startsWith(root + sep)
  } catch {
    return false
  }
}

export function allowedDesktopFile(url: string, type: string, entry: string) {
  if (type === 'mainFrame') return url === pathToFileURL(entry).href
  if (type === 'subFrame') return false
  return allowedTileRequest(url, dirname(entry))
}

export class TileWindow {
  private current?: { id: string; window: BrowserWindow; generation: number; visible: boolean }
  constructor(private emit: (event: TileWindowEvent) => void) {}

  private report() {
    if (!this.current) return
    const { id, visible, generation } = this.current
    this.emit({ id, state: visible ? 'visible' : 'hidden', generation })
  }

  clear() {
    const child = this.current
    this.current = undefined
    if (child && !child.window.isDestroyed()) child.window.destroy()
  }
  async apply(request: WindowRequest) {
    if (request.action === 'open') {
      this.clear()
      const rendererDir = resolve(__dirname, '../renderer')
      const entryFile = join(rendererDir, 'tiles.html')
      const entryURL = pathToFileURL(entryFile).href
      const isolated = session.fromPartition('hq-tile-window-' + randomUUID(), { cache: false })
      isolated.setPermissionCheckHandler(() => false)
      isolated.setPermissionRequestHandler((_web, _permission, reply) => reply(false))
      isolated.setDevicePermissionHandler(() => false)
      isolated.setDisplayMediaRequestHandler((_request, reply) => reply(null))
      isolated.on('will-download', (event) => event.preventDefault())
      isolated.webRequest.onBeforeRequest((details, done) => {
        done({ cancel: !allowedTileRequest(details.url, rendererDir) })
      })
      const window = new BrowserWindow({
        title: say('Tiles'),
        width: 960,
        height: 720,
        minWidth: 380,
        minHeight: 360,
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
          session: isolated,
          preload: join(__dirname, 'tile-feed.cjs'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          webviewTag: false,
          disableDialogs: true,
          devTools: false,
          spellcheck: false,
        },
      })
      const child = { id: request.id, window, generation: 0, visible: false }
      this.current = child
      // The owner can be minimized on another display. Only the presentation
      // window and its own sandboxed preload know whether anyone can see it.
      let occluded = false
      let shown = false
      let minimized = false
      const sync = () => {
        if (this.current !== child || window.isDestroyed()) return
        const visible = shown && !minimized && !occluded
        if (child.visible === visible) return
        child.visible = visible
        child.generation++
        if (!visible && !window.webContents.isDestroyed()) window.webContents.send('hq:tile-page', null)
        this.report()
      }
      // On macOS hide can fire before isVisible() changes. Use the event
      // itself for native state, separately from renderer occlusion.
      window.on('show', () => { shown = true; sync() })
      window.on('hide', () => { shown = false; sync() })
      window.on('minimize', () => { minimized = true; sync() })
      window.on('restore', () => { minimized = false; shown = true; sync() })
      // macOS can order a window out without delivering either hide or a
      // visibilitychange to the page. Reconcile locally, without polling the
      // report or its gateway. Only the detached dashboard owns this timer.
      const visibilityCheck = setInterval(() => {
        if (this.current !== child || window.isDestroyed()) return
        shown = window.isVisible()
        minimized = window.isMinimized()
        sync()
      }, 2500)
      visibilityCheck.unref()
      window.webContents.ipc.on('hq:tile-visible', (_event, visible) => {
        occluded = visible !== true
        sync()
      })
      window.webContents.on('render-process-gone', () => {
        if (!window.isDestroyed()) window.destroy()
      })
      window.on('page-title-updated', (e) => e.preventDefault())
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-attach-webview', (e) => e.preventDefault())
      window.webContents.on('will-navigate', (e) => e.preventDefault())
      window.webContents.on('will-redirect', (e) => e.preventDefault())
      window.webContents.on('will-frame-navigate', (e) => {
        if (e.isMainFrame) {
          if (e.url !== entryURL) e.preventDefault()
        } else if (e.url !== 'about:srcdoc' && e.url !== 'about:blank') {
          e.preventDefault()
        }
      })
      window.once('closed', () => {
        clearInterval(visibilityCheck)
        isolated.webRequest.onBeforeRequest(null)
        void isolated.clearStorageData().catch(() => {})
        if (this.current === child) this.current = undefined
        this.emit({ id: child.id, state: 'closed', generation: child.generation })
      })
      try {
        await window.loadFile(entryFile)
        if (window.isDestroyed()) return false
        window.show()
        shown = window.isVisible()
        sync()
        return true
      } catch {
        if (!window.isDestroyed()) window.destroy()
        throw Error('Could not open the dashboard window.')
      }
    }
    if (!this.current || this.current.id !== request.id) return false
    if (request.action === 'close') {
      this.clear()
      return false
    }
    if (request.action !== 'show') {
      this.report()
      return true
    }
    // A delayed response from before minimize must never repaint on restore.
    if (!this.current.visible || request.generation !== this.current.generation) return true
    if (!this.current.window.isVisible() || this.current.window.isMinimized()) return true
    this.current.window.webContents.send('hq:tile-page', request.page)
    return true
  }
}
