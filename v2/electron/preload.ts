import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge, DesktopEvent, ScreenPacket } from '../src/shared/types'
const utility=process.argv.find(arg=>arg.startsWith('--hq-utility='))?.split('=')[1]
const api: Bridge = {
  utility:utility==='settings'||utility==='tasks'||utility==='file'||utility==='screen'||utility==='watchBrowser'?utility:undefined,
  windowAction:q=>ipcRenderer.invoke('hq:window',q),
  call: (key, payload) => ipcRenderer.invoke('hq:call', key, payload),
  rpc: (profile, method, params) => ipcRenderer.invoke('hq:rpc', profile, method, params),
  dropped: (file) => ipcRenderer.invoke('hq:drop', webUtils.getPathForFile(file)),
  terminalSend: (packet) => ipcRenderer.send('hq:terminal-input', packet),
  terminalListen(fn) {
    const handler = (
      _event: Electron.IpcRendererEvent,
      packet: import('../src/shared/setup').TerminalOutput,
    ) => fn(packet)
    ipcRenderer.on('hq:terminal', handler)
    return () => ipcRenderer.removeListener('hq:terminal', handler)
  },
  clawLiveListen(fn) {
    const handler=(_event:Electron.IpcRendererEvent,packet:import('../src/shared/clawLive').LivePacket)=>fn(packet)
    ipcRenderer.on('hq:claw-live',handler)
    return ()=>ipcRenderer.removeListener('hq:claw-live',handler)
  },
  screenSend: (id, data) => ipcRenderer.send('hq:screen-data', id, data),
  screenListen(fn) {
    const handler = (_event: Electron.IpcRendererEvent, packet: ScreenPacket) => fn(packet)
    ipcRenderer.on('hq:screen', handler)
    return () => ipcRenderer.removeListener('hq:screen', handler)
  },
  listen(fn) {
    const handler = (_event: Electron.IpcRendererEvent, event: DesktopEvent) => fn(event)
    ipcRenderer.on('hq:event', handler)
    return () => {
      ipcRenderer.removeListener('hq:event', handler)
    }
  },
}
contextBridge.exposeInMainWorld('hq', api)
