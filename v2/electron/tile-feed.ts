import { contextBridge, ipcRenderer } from 'electron'
import type { ReportPage } from '../src/shared/tileWindow'
contextBridge.exposeInMainWorld('tileFeed', (show: (page: ReportPage) => void) => {
  ipcRenderer.on('hq:tile-page', (_event, page: ReportPage) => show(page))
})
