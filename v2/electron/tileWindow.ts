import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { TileWindowEvent, WindowRequest } from '../src/shared/tileWindow'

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
      const window = new BrowserWindow({
        width: 960,
        height: 720,
        minWidth: 380,
        minHeight: 360,
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
          preload: join(__dirname, 'tile-feed.cjs'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: false,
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
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', (e) => e.preventDefault())
      window.once('closed', () => {
        clearInterval(visibilityCheck)
        if (this.current === child) this.current = undefined
        this.emit({ id: child.id, state: 'closed', generation: child.generation })
      })
      try {
        await window.loadFile(join(__dirname, '../renderer/tiles.html'))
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
