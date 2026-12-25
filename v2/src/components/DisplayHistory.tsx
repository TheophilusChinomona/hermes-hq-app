import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Images,RefreshCw,ZoomIn,ZoomOut} from 'lucide-react'
import {addFiles,get,newDraftKey,startDraft,toast,useHQ} from '../store'
import {errorText} from '../shared/identity'
import type {Bot} from '../shared/types'
import type {Capture} from '../shared/screenShots'
import {Button,Dialog,Feedback,Spinner,useResource} from './ui'
import {takeScreenSetup} from '../screenSetup'
import './display.css'

function ImageCapture({token,zoom=1,onClick}:{token:string;zoom?:number;onClick?:()=>void}){
 const resource=useResource(()=>window.hq.call('screenShots',{action:'read',token}),[token])
 const result=resource.value
 if(!result)return <Feedback {...resource}/>
 if('expired' in result)return <p role="status" className="capture-expired">{uiText("This screenshot expired. The gateway keeps only its most recent screenshots.")}</p>
 if(!('data' in result))return null
 const image=<img alt="Tool screenshot" src={result.data} style={{width:zoom*100+'%',maxHeight:zoom===1?'100%':'none'}}/>
 return onClick?<button className="capture-step" type="button" aria-label={uiText("Open screenshot")} onClick={onClick}>{image}</button>:image
}
export function StepCapture({token}:{token:string}){
 const [open,change]=useState(false)
 return <>
   <ImageCapture key={token} token={token} onClick={()=>change(true)}/>
   {open&&<Gallery single={token} close={()=>change(false)}/>}
 </>
}
export function Gallery({single,profile,close}:{single?:string;profile?:string;close:()=>void}){
 const [items,set]=useState<Capture[]>([])
 const [selected,pick]=useState('')
 const [zoom,scale]=useState(1)
 const [failure,error]=useState('')
 const [busy,loading]=useState(!!profile)
 const [tick,retry]=useState(0)
 const body=useRef<HTMLDivElement>(null)
 const index=Math.max(0,items.findIndex(i=>i.token===selected))
 const item=items[index]
 const token=single||item?.token
 useEffect(()=>{
   if(!profile)return
   let active=true,timer:ReturnType<typeof setTimeout>|undefined,working=false
   const read=async()=>{
     if(!active||working||windowHidden())return
     clearTimeout(timer)
     working=true
     try{
       const result=await window.hq.call('screenShots',{action:'list',profile})
       if(!active||!('items' in result))return
       set(result.items)
       error(result.unavailable?'Can’t refresh screenshots right now.':'')
     }catch(e){if(active)error(errorText(e))}
     finally{
       working=false
       if(active){loading(false);timer=setTimeout(()=>void read(),6500)}
     }
   }
   const visibility=()=>{if(!windowHidden())void read()}
   void read()
   onVisibilityChange(visibility)
   return ()=>{active=false;clearTimeout(timer);offVisibilityChange(visibility)}
 },[profile,tick])
 useEffect(()=>{scale(1);body.current?.scrollTo(0,0)},[token])
 function choose(i:number){
   if(!items[i])return
   pick(i===0?'':items[i].token)
 }
 return <Dialog label={single?'Screenshot':uiText("Latest screenshots")} header className="capture-dialog" onClose={close}>
   <div className="capture-body" ref={body} tabIndex={0} aria-label={uiText("Screenshot viewer")} role="region"
     onKeyDown={e=>{
       if(!single&&zoom===1){
         if(e.key==='ArrowLeft')choose(index+1)
         if(e.key==='ArrowRight')choose(index-1)
         if(e.key==='Home')choose(0)
         if(e.key==='End')choose(items.length-1)
       }
     }}>
     {token?<ImageCapture key={token} token={token} zoom={zoom}/>:busy?<Spinner/>:
       <p role="status">{failure||'Screenshots will appear here when this Bot uses its browser or computer.'}</p>}
   </div>
   {item&&<div className="capture-summary">
     <strong>{item.caption}</strong>
     <time dateTime={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleString()}</time>
     {failure&&<small>{errorWords(failure)}</small>}
   </div>}
   <div className="capture-actions">
    {!single&&<>
      <Button plain icon={ArrowLeft} label={uiText("Older screenshot")} disabled={index>=items.length-1} onClick={()=>choose(index+1)}/>
      <span>{items.length?items.length-index+' of '+items.length:'No screenshots'}</span>
      <Button plain icon={ArrowRight} label={uiText("Newer screenshot")} disabled={!index} onClick={()=>choose(index-1)}/>
      <Button plain icon={RefreshCw} data-page-refresh label={uiText("Refresh screenshots")} onClick={()=>retry(v=>v+1)}/>
    </>}
    <Button plain icon={ZoomOut} label={uiText("Zoom out")} disabled={!token||zoom===1} onClick={()=>scale(z=>z-.5)}/>
    <button className="display-zoom" aria-label={uiText("Fit screenshot")} onClick={()=>scale(1)} disabled={zoom===1}>{zoom===1?uiText("Fit"):zoom*100+'%'}</button>
    <Button plain icon={ZoomIn} label={uiText("Zoom in")} disabled={!token||zoom===4} onClick={()=>scale(z=>z+.5)}/>
   </div>
 </Dialog>
}
export function DisplayHistory({bot,setup,command,managed}:{bot:Bot;setup:boolean;command?:string|null;managed?:boolean}){
 const [open,show]=useState(false)
 const [review,ask]=useState(false)
 useEffect(()=>{if(takeScreenSetup(bot.id)&&!get().host?.readOnly)ask(true)},[bot.id])
 const [preparing,busy]=useState(false)
 const host=useHQ(s=>s.host)
 const source=!command && host?.platform==='darwin'
 const [result,report]=useState('')
 const [checking,check]=useState(false)
 async function checkSetup(){
   if(checking)return
   check(true)
   try{report(await window.hq.call('screenCheck',{profile:bot.id}))}
   catch(e){report(errorText(e))}
   finally{check(false)}
 }
 async function draft(){
   if(preparing)return
   const {key,modal}=get()
   busy(true)
   try{
     const archive=source?await window.hq.call('screenSetup',undefined):undefined
     if(get().key!==key||get().modal!==modal||get().host?.readOnly)return
     const text=archive?
       'Help me set up live screen sharing on the Mac running Hermes. Verify the attached screen setup archive before opening it. Expected SHA-256 is '+archive.sha256+'. Review its setup instructions and explain the permissions needed for viewing and control. Wait for my confirmation before installing anything. After setup, verify viewing and control separately.':
       'Help me set up live screen sharing on the computer running Hermes. Check what this computer supports and explain which permissions it needs. Wait for my confirmation before installing anything, changing permissions or restarting Hermes. Verify viewing and control separately.'
     const target=newDraftKey(bot.id)
     const prior=get().threads[target]
     startDraft(bot.id,text)
     const after=get()
     if(archive&&after.key===target&&after.threads[target]!==prior&&after.threads[target]?.draft===text)await addFiles([archive.file],target)
   }catch(e){toast(e)}
   finally{busy(false)}
 }
 return <>
   <div className="capture-entry">
    <button className="secondary" onClick={()=>show(true)}><Images size={16}/>{uiText("Latest screenshots")}</button>
    {!command&&!managed&&<button className="secondary" disabled={checking} onClick={()=>void checkSetup()}>{checking?<Spinner/>:'Check setup'}</button>}
    {setup&&!host?.readOnly&&<button className="secondary" onClick={()=>ask(true)}>{uiText("Set up screen sharing")}</button>}
   </div>
   {result&&<p role="status">{result}</p>}
   {open&&<Gallery profile={bot.id} close={()=>show(false)}/>}
   {review&&<Dialog label={uiText("Set up screen sharing")} className="capture-setup" header onClose={()=>{if(!preparing)ask(false)}}
     footer={<>
      <button disabled={preparing} className="secondary" onClick={()=>ask(false)}>{uiText("Cancel")}</button>
      <button disabled={preparing} className="primary" onClick={()=>void draft()}>{preparing?<Spinner/>:'Review draft'}</button>
     </>}>
    <div className="dialog-body">
     <p>Start a new draft with {bot.name} to check this computer and review setup. Sharing can expose everything on screen. Control also allows keyboard and mouse input.</p>
     {source&&<p>HQ will attach the verified Mac setup files bundled with HQ Bot. The files stay on this device until you send the draft.</p>}
     {command&&<><p>{uiText("The gateway suggests this installation command. Review it before using Terminal.")}</p><code>{command}</code></>}
    </div>
   </Dialog>}
 </>
}

