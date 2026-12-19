import { contextBridge, ipcRenderer } from 'electron'
import type { ReportPage } from '../src/shared/tileWindow'
contextBridge.exposeInMainWorld('tileFeed', (show: (page: ReportPage | null) => void) => {
  ipcRenderer.on('hq:tile-page', (_event, page: ReportPage | null) => show(document.hidden ? null : page))
  const sync = () => {
    if (document.hidden) show(null)
    ipcRenderer.send('hq:tile-visible', !document.hidden)
  }
  document.addEventListener('visibilitychange', sync)
  sync()
})
