import {uiText} from '../../shared/localization'
import {useLayoutEffect,useRef,useState,type MutableRefObject} from 'react'
import {Terminal} from '@xterm/xterm'
import {FitAddon} from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import {errorText} from '../../shared/identity'
import {get} from '../../store'
import {linkDestination,linksAt,terminalLink} from '../../shared/terminalLinks'
import {Dialog} from '../ui'
import {maxKeys,shellCopyOffer,type Face,type ShellPhase,type ShellRequest} from '../../shared/shells'

export type ScreenStatus={phase:ShellPhase;message:string}
export type ScreenActions={clear:()=>void;copy:()=>string;send:(s:string)=>void;paste:(s:string)=>void;focus:()=>void;retry:()=>void}
export type Mode='Ctrl'|'Alt'|undefined

function family(face:Face){
 return (face==='Hack Nerd Font'?'"HQ Hack"':face==='Menlo'?'Menlo':'ui-monospace')+', "SF Mono", Menlo, monospace'
}
function theme(el:HTMLElement){
 const styles=getComputedStyle(el)
 const value=(name:string)=>styles.getPropertyValue(name).trim()
 return {background:value('--pane'),foreground:value('--text'),cursor:value('--accent-ink'),selectionBackground:value('--strong')}
}
export type ShellTransport={
  call:(q:ShellRequest)=>Promise<unknown>
  listen:(receive:(event:import('../../shared/shells').ShellEvent)=>void)=>()=>void
}
type Props={
  transport?:ShellTransport
  page:string;id:string;name:string;size:number;face:Face;selected:boolean
  api:MutableRefObject<Map<string,ScreenActions>>
  mode:Mode;reset:()=>void
  onCopyOffer?:(value:string)=>void
  onStatus:(s:ScreenStatus)=>void;onError:(s:string)=>void;onPaste:(s:string)=>void
}
export function Screen(props:Props){
 const root=useRef<HTMLDivElement>(null)
 const instance=useRef<Terminal|undefined>(undefined)
 const refresh=useRef<(()=>void)|undefined>(undefined)
 const [link,offer]=useState('')
 const handlers=useRef(props)
 handlers.current=props
 const {page,id,name,selected,face,size,api}=props
 useLayoutEffect(()=>{
  const el=root.current!
  const term=instance.current=new Terminal({
   allowProposedApi:false,allowTransparency:false,scrollback:5000,screenReaderMode:true,
   minimumContrastRatio:4.5,fontSize:handlers.current.size,fontFamily:family(handlers.current.face),theme:theme(el),
   cursorBlink:false,macOptionIsMeta:true,disableStdin:true,
   // A link the program names itself (OSC 8). Its text can say anything, so the address is shown first.
   linkHandler:{activate:(_,text)=>review(text)},
  })
  const fitter=new FitAddon()
  term.loadAddon(fitter)
  term.open(el)
  // A program printing terminal control sequences has no clipboard grant.
  function review(text:string){
    const href=terminalLink(text)
    if(href&&!disposed&&ready&&handlers.current.selected)offer(href)
  }
  const links=term.registerLinkProvider({provideLinks:(y,found)=>found(linksAt(term.buffer.active,y).map(({text,start,end})=>
    ({text,range:{start,end},activate:()=>review(text)})))})
  const block=term.parser.registerOscHandler(52,payload=>{
    const target=handlers.current
    if(!disposed && ready && target.selected && target.onCopyOffer && document.hasFocus() && !document.hidden){
      const value=shellCopyOffer(payload)
      if(value)target.onCopyOffer(value)
    }
    return true
  })
  let disposed=false
  let ready=false
  const error=(e:unknown)=>{if(!disposed)handlers.current.onError(errorText(e)||'Couldn’t reach the shell.')}
  const transport=handlers.current.transport
  const call=(q:ShellRequest)=>{void (transport?transport.call(q):window.hq.call('shells',q)).catch(error)}
  const fit=()=>{
    if(disposed||!el.clientHeight||!el.clientWidth)return
    fitter.fit()
  }
  refresh.current=fit
  const dimensions=()=>({cols:term.cols,rows:term.rows})
  function attach(){
    ready=false
    term.options.disableStdin=true
    term.reset()
    fit()
    call({action:'attach',page,key:id,size:dimensions()})
  }
  const send=(data:string,binary=false)=>{
    if(!ready||!handlers.current.selected)return
    const mode=handlers.current.mode
    if(mode){
      handlers.current.reset()
      if(mode==='Alt')data='\x1b'+data
      else if(data.length===1){
        const code=data.toUpperCase().charCodeAt(0)
        if(code>=64&&code<=95||code===32)data=String.fromCharCode(code&31)
        else if(code===63)data='\x7f'
      }
    }
    const bytes=binary?Uint8Array.from(data,c=>c.charCodeAt(0)):new TextEncoder().encode(data)
    if(bytes.length>maxKeys)return error(Error('Paste less than 64 KB at a time.'))
    call({action:'keys',page,key:id,bytes})
  }
  const receive=(event:import('../../shared/shells').ShellEvent)=>{
    if(event.kind!=='shells'||event.page!==page||!('key' in event)||event.key!==id||disposed)return
    if(event.type==='output'){
      term.write(event.data,()=>{
        if(!disposed)call({action:'consumed',page,key:id,bytes:event.data.byteLength})
      })
    }else{
      const {phase,message,reset}=event
      if(reset)term.reset()
      ready=phase==='connected'||phase==='retrying'&&ready
      term.options.disableStdin=!ready
      handlers.current.onStatus({phase,message})
    }
  }
  const listen=transport?transport.listen(receive):window.hq.listen(event=>{if(event.kind==='shells')receive(event)})
  term.onData(s=>send(s))
  term.onBinary(s=>send(s,true))
  term.onResize(()=>{if(ready)call({action:'resize',page,key:id,size:dimensions()})})
  // Reserve Shift+Tab for leaving the terminal with the keyboard.
  term.attachCustomKeyEventHandler(e=>!(e.key==='Tab'&&e.shiftKey||e.metaKey&&['v','c','+','=','-','0'].includes(e.key.toLowerCase())))
  const observer=new ResizeObserver(fit)
  observer.observe(el)
  const colors=new MutationObserver(()=>{term.options.theme=theme(el)})
  colors.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme']})
  api.current.set(id,{
    send,clear:()=>term.clear(),copy:()=>term.getSelection()||Array.from({length:term.buffer.active.length},
      (_,i)=>term.buffer.active.getLine(i)?.translateToString(true)??'').join('\n').trimEnd(),
    focus:()=>term.focus(),paste:s=>term.paste(s),retry:attach,
  })
  attach()
  return ()=>{
    disposed=true
    api.current.delete(id)
    listen()
    observer.disconnect()
    colors.disconnect()
    block.dispose()
    links.dispose()
    offer('')
    term.dispose()
    instance.current=undefined
    refresh.current=undefined
  }
 },[page,id,api])
 useLayoutEffect(()=>{
   const term=instance.current
   if(!term)return
   term.options.fontSize=size
   term.options.fontFamily=family(face)
   term.textarea?.setAttribute('aria-label',name+' input')
   refresh.current?.()
   if(face==='Hack Nerd Font')void document.fonts.load(size+'px "HQ Hack"').then(()=>{
     if(instance.current!==term||handlers.current.face!==face)return
     term.options.fontFamily=family(face)+' '
     refresh.current?.()
   }).catch(()=>handlers.current.onError('Couldn’t load the terminal font.'))
 },[size,face,name])
 useLayoutEffect(()=>{
   if(selected){
    refresh.current?.()
    instance.current?.focus()
   }
 },[selected])
 const close=()=>{offer('');instance.current?.focus()}
 const destination=link?linkDestination(link):undefined
 return <><div className="shell-screen" hidden={!selected} ref={root} aria-label={name} role="region"
   onPasteCapture={e=>{e.preventDefault();e.stopPropagation();handlers.current.onPaste(e.clipboardData.getData('text/plain'))}}
   onKeyDown={e=>{if(e.key==='Escape'&&!e.shiftKey)e.stopPropagation()}}/>
  {destination&&selected&&<Dialog className="shell-dialog" header label={uiText("Open Link from Terminal?")} onClose={close} footer={<>
    <button type="button" data-focus className="secondary" onClick={close}>{uiText("Cancel")}</button>
    <button type="button" className="primary" onClick={()=>{
      void window.hq.call('external',{url:link,browser:get().prefs.linkBrowser}).catch(e=>handlers.current.onError(errorText(e)))
      close()
    }}>{uiText("Open")}</button>
  </>}>
    <div className="dialog-body"><strong className="shell-link">{destination.host}</strong><p className="shell-link">{destination.full}</p></div>
  </Dialog>}</>
}

