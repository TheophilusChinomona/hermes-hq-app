import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { WindowRequest } from '../src/shared/tileWindow'

export class TileWindow {
  private current?: { id: string; window: BrowserWindow }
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
      this.current = { id: request.id, window }
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', (e) => e.preventDefault())
      window.once('closed', () => {
        if (this.current?.window === window) this.current = undefined
      })
      try {
        await window.loadFile(join(__dirname, '../renderer/tiles.html'))
        if (window.isDestroyed()) return false
        window.show()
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
    if (request.action !== 'show') return true
    this.current.window.webContents.send('hq:tile-page', request.page)
    return true
  }
}
