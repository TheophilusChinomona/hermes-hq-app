import {BrowserWindow, type Session} from 'electron'
import {MediaStreams} from './mediaStreams'
import type {PlayerRequest} from '../src/shared/types'
const bounded=(n:number,low:number,high:number,fallback:number)=>Number.isFinite(n)?Math.max(low,Math.min(n,high)):fallback

export class MediaWindows extends MediaStreams {
  private session?:Session
  private players=new Map<string,BrowserWindow>()
  bind(session:Session){
    this.session=session
    session.protocol.handle('hq-media',req=>this.serve(req))
  }
  async detach({ticket,position,playing,volume,muted,speed}:PlayerRequest){
    const entry=this.entries.get(ticket)
    if(!this.session||!entry||entry.released)throw Error('Open the recording again.')
    const existing=this.players.get(ticket)
    if(existing){existing.show();return}
    const video=entry.mime.startsWith('video/')
    const tag=video?'video':'audio'
    // An opaque document with no preload, network access or chat bridge.
    // Only generated IDs and finite numbers enter its media controls.
    const html=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src hq-media:; style-src 'unsafe-inline'; base-uri 'none'">
      <style>html{color-scheme:dark;background:#121212}body{margin:0;height:100vh;display:grid;place-items:center}
      video{width:100%;height:100%;position:absolute}audio{width:95%}</style>
      <${tag} controls preload="auto" src="hq-media://preview/${ticket}"></${tag}>`
    const documentURL='data:text/html;charset=utf-8,'+encodeURIComponent(html)
    const win=new BrowserWindow({title:entry.name,width:video?820:480,height:video?540:148,minHeight:130,minWidth:340,
      backgroundColor:'#121212',show:false,autoHideMenuBar:true,
      webPreferences:{session:this.session,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,
        disableDialogs:true,devTools:false,spellcheck:false,
        autoplayPolicy:'no-user-gesture-required'}})
    entry.players++
    this.players.set(ticket,win)
    win.on('page-title-updated',event=>event.preventDefault())
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    win.webContents.on('will-attach-webview',e=>e.preventDefault())
    win.webContents.on('will-navigate',e=>e.preventDefault())
    win.webContents.on('will-redirect',e=>e.preventDefault())
    win.webContents.on('will-frame-navigate',e=>{if(!e.isMainFrame||e.url!==documentURL)e.preventDefault()})
    win.once('closed',()=>{this.players.delete(ticket);this.release(ticket,true)})
    try{
      await win.loadURL(documentURL)
      await win.webContents.executeJavaScript(`(async () => {
        const p=document.querySelector('${tag}')
        if(!p.readyState)await new Promise((resolve,reject)=>{
          if(p.error)return reject()
          const timer=setTimeout(reject,25000)
          p.addEventListener('loadedmetadata',()=>{clearTimeout(timer);resolve()},{once:true})
          p.addEventListener('error',()=>{clearTimeout(timer);reject()},{once:true})
        })
        p.currentTime=${bounded(position,0,1e8,0)}
        p.muted=${!!muted}
        p.volume=${bounded(volume,0,1,1)}
        p.playbackRate=${bounded(speed,.25,4,1)}
        if(${!!playing})void p.play().catch(()=>{})
        p.focus()
      })()`)
      win.show()
    }catch{if(!win.isDestroyed())win.destroy();throw Error('Could not open the media window.')}
  }
  clear(){for(const win of this.players.values())if(!win.isDestroyed())win.destroy();super.clear()}
  dispose(){this.clear();this.session?.protocol.unhandle('hq-media')}
}
