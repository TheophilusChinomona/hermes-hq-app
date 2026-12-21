import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { accessHeaders,normalizeGateway } from './remoteAuth'
import type { AccessToken } from '../src/shared/gateways'

// Access can require a service token on every visit to the *gateway*,
// including the return from the identity provider. A one-attempt, in-memory
// session keeps those headers out of the browser, IPC, URLs and other logins.
export function accessSignIn(parent:BrowserWindow,address:string,token:AccessToken,attempt:AbortController){
  const signal=attempt.signal
  const base=normalizeGateway(address)
  const baseOrigin=new URL(base).origin
  const service=accessHeaders(token)
  const allowedTypes=new Set(['mainFrame','subFrame','xmlHttpRequest','script','stylesheet','image','other'])
  let popup:BrowserWindow|undefined
  let done=false
  const close=()=>{
    done=true
    if(popup && !popup.isDestroyed())popup.destroy()
    signal.removeEventListener('abort',close)
  }
  signal.addEventListener('abort',close,{once:true})
  const open=async (url:string)=>{
    if(signal.aborted || done || !url.startsWith(base+'/auth/native/authorize?'))throw Error('Cancelled')
    const callback=new URL(new URL(url).searchParams.get('redirect_uri')!)
    if(callback.hostname!=='127.0.0.1' || callback.protocol!=='http:' || callback.pathname!=='/callback') throw Error('Invalid callback')
    const isolated=session.fromPartition('hq-login-'+randomUUID(),{cache:false})
    isolated.setPermissionCheckHandler(()=>false)
    isolated.setPermissionRequestHandler((_web,_perm,reply)=>reply(false))
    isolated.on('will-download',e=>e.preventDefault())
    isolated.webRequest.onBeforeSendHeaders((details,respond)=>{
      const address=URL.parse(details.url)
      const headers={...details.requestHeaders}
      for(const key of Object.keys(headers)) if(/^cf-access-client-(?:id|secret)$/i.test(key))delete headers[key]
      const returning=address?.origin===callback.origin && address.pathname===callback.pathname
      if(!address || (address.protocol!=='https:' && !returning) || address.username || address.password){
        respond({cancel:true});return
      }
      if(address.origin===baseOrigin && allowedTypes.has(details.resourceType))Object.assign(headers,service)
      respond({requestHeaders:headers})
    })
    popup=new BrowserWindow({parent,title:'Gateway sign-in',width:620,height:760,minWidth:360,minHeight:420,
      webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false,devTools:false}})
    popup.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    popup.on('closed',()=>{
      if(!done)attempt.abort()
      isolated.webRequest.onBeforeSendHeaders(null)
      void isolated.clearStorageData().catch(()=>{})
    })
    await popup.loadURL(url)
  }
  return {open,close}
}
