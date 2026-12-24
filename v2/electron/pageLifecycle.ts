import type { BrowserWindow } from 'electron'
import type { DeviceLink } from './userDevice/service'

type PageWindow = Pick<BrowserWindow, 'on'> & { webContents: Pick<BrowserWindow['webContents'], 'on'> }

/**
 * A window outlives its page: the first load, a reload and a crash all end what the page was doing.
 * Closing this Mac's link to the gateway is permanent, so only the end of the window may do it.
 */
export function followPage(w: PageWindow, device: Pick<DeviceLink, 'stopRunning' | 'close'> | undefined, on: {
  navigating: () => void
  /** The page is gone. The window may load another. */
  leave: () => void
  closed: () => void
}) {
  const leave = () => {
    device?.stopRunning()
    on.leave()
  }
  w.webContents.on('did-start-navigation', (event) => {
    if (!event.isMainFrame) return
    on.navigating()
    leave()
  })
  w.webContents.on('render-process-gone', leave)
  w.on('closed', () => {
    device?.close()
    on.closed()
  })
}
