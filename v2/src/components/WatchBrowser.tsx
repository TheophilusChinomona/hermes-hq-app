import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Check,Copy,Eye,Globe,Hand,Monitor,RefreshCw,RotateCw,Settings2} from 'lucide-react'
import {BrowserCloud} from './BrowserCloud'
import {BrowserSetup} from './BrowserSetup'
import {get,modal,toast,useHQ} from '../store'
import {BrowserPolicy} from './BrowserPolicy'
import {useLiveTool} from '../liveTools'
import {errorText,keyFor} from '../shared/identity'
import {addressURL} from '../shared/browser'
import {browserBlocked,chromeProfilesHelp} from '../shared/browserChoice'
import type {Bot,Thread} from '../shared/types'
import type {BrowserChange,BrowserConfig,BrowserSession,WatchDialog,WatchFrame,WatchInput,WatchState} from '../shared/watch'
import {Button,Dialog,Feedback,Row,Section,Spinner,copy,useResource} from './ui'
import { viewerVisibility } from './viewerVisibility'
import './watch.css'

const call=(q:import('../shared/watch').WatchRequest)=>window.hq.call('watchBrowser',q)
type Send=(input:WatchInput)=>void

function ChangeProfile({bot,initial,back}:{bot:Bot;initial:BrowserConfig;back?:()=>void}){
 const [data,show]=useState(initial)
 const [confirmation,ask]=useState<{change:BrowserChange;label:string;detail:string}>()
 const [busy,setBusy]=useState(false)
 const [warning,warn]=useState('')
 const readOnly=useHQ(s=>s.host?.readOnly)
 const choice=data.choice
 async function update(change?:BrowserChange){
   if(busy||readOnly)return
   warn('');setBusy(true)
   try{
     const review=change?.mode==='copy'?data.sources?.find(s=>s.id===change.source)?.review:data.review
     const result=await window.hq.call('watchConfig',{profile:bot.id,change,sources:!change,review})
     if(!result.choice)throw Error('The browser plugin changed. Reopen the browser.')
     show(result)
   }catch(e){warn(errorText(e))}
   finally{setBusy(false);ask(undefined)}
 }
 const mode=choice?.reason==='cloud'?'Browser Use Cloud':choice?.source?.name||'Bot’s own browser'
 return <div className="dialog-body watch-settings">
   {back&&<button className="secondary" disabled={busy} onClick={back}><ArrowLeft size={15}/>{uiText("Back to browser")}</button>}
   <Section title={bot.name+'’s browser'}>
     {choice?<Row icon={Globe} detail={choice.source?.account||browserBlocked(choice,bot.name)||'On the gateway computer'}>{mode}</Row>
       :<p className="settings-note">{uiText("Browser profile settings aren’t available for this Bot on this gateway.")}</p>}
     {readOnly?<p className="settings-note">{uiText("This gateway is read-only.")}</p>:confirmation?
       <div className="watch-confirm">
         <strong>{confirmation.label}</strong>
         <p>{confirmation.detail}</p>
         <div>
           <button className="secondary" disabled={busy} onClick={()=>ask(undefined)}>{uiText("Cancel")}</button>
           <button className="pill" disabled={busy} onClick={()=>void update(confirmation.change)}>{busy?<Spinner/>:'Confirm change'}</button>
         </div>
       </div>:choice&&<>
         {choice.takeover&&<Row action={()=>ask({change:{mode:'takeover'},label:'Move browser management to HQ?',detail:'HQ will manage this Bot’s browser instead of the current provider. Finish any work in the other browser first.'})}>{uiText("Take over management…")}</Row>}
         {choice.changeable&&!busy&&<>
           {(choice.source||choice.reason==='cloud')&&<Row action={()=>ask({change:{mode:'own'},label:'Use the Bot’s own browser?',detail:'Close the current browser and use its separate profile on this computer.'})}>{uiText("Use own browser…")}</Row>}
           {choice.source&&<Row action={()=>ask({change:{mode:'refresh'},label:'Refresh the profile copy?',detail:'Replace the Bot’s copy with the latest sign-ins and data from '+choice.source!.name+'. The original stays on this computer.'})}>{uiText("Refresh profile copy…")}</Row>}
           {!choice.hosted&&<Row action={()=>void update()} detail={uiText("Copy a Chrome profile on the gateway computer.")}>{uiText("Choose a profile…")}</Row>}
           {!choice.hosted&&<Row icon={Monitor} action={()=>ask({change:{mode:'window',normal:!choice.normal},label:choice.normal?'Hide the browser window?':'Show the browser window?',detail:'The change applies to this Bot on the gateway computer and may restart the browser.'})} detail={choice.normal?'Visible':uiText("Hidden")}>{uiText("Browser window")}</Row>}
           {data.cloud&&choice.reason!=='cloud'&&<Row action={()=>ask({change:{mode:'cloud'},label:'Use Browser Use Cloud?',detail:'This Bot will use the cloud browser configured for the gateway. Browser data will be handled by that service.'})}>{uiText("Use Browser Use Cloud…")}</Row>}
         </>}
       </>}
   </Section>
   {!confirmation&&<BrowserPolicy key={JSON.stringify(choice)} profile={bot.id} disabled={busy} refresh={()=>void update()}/>}
   {data.cloud&&!confirmation&&<BrowserCloud changed={()=>void window.hq.call('watchConfig',{profile:bot.id}).then(show).catch(toast)}/>}
   {data.sources&&!confirmation&&<Section title={uiText("Chrome profiles")}>
     {data.sources.length?data.sources.map(s=><Row key={s.id} detail={s.account} action={busy?undefined:()=>ask({change:{mode:'copy',source:s.id},label:'Copy '+s.name+' for '+bot.name+'?',detail:'This Bot will be able to use the copied profile’s website sign-ins and access those accounts. The original profile will stay separate.'})}>{s.name}</Row>):
       <p className="settings-note watch-help">{chromeProfilesHelp(data.reason,data.program)}</p>}
   </Section>}
   {busy&&!confirmation&&<Spinner/>}
   {warning&&<p role="alert">{warning}</p>}
 </div>
}

function PagePrompt({box,send}:{box:WatchDialog;send:Send}){
 const [text,set]=useState(box.text??'')
 const [waiting,wait]=useState(false)
 const answer=(accept:boolean,account?:number)=>{
   if(waiting)return
   wait(true)
   send({type:'answer',id:box.id,accept,account,text:box.kind==='prompt'?text:undefined})
 }
 return <form className="watch-prompt" aria-label={uiText("Browser request")} onSubmit={e=>{e.preventDefault();if(!box.accounts.length)answer(true)}}>
   <strong>{box.site||'The page asks'}</strong>
   <p>{box.message}</p>
   {box.kind==='prompt'&&<input aria-label={uiText("Answer")} className="field" value={text} maxLength={2000} onChange={e=>set(e.currentTarget.value)}/>}
   {box.accounts.map((name,i)=><button type="button" className="secondary" disabled={waiting} key={i} onClick={()=>answer(true,i)}>{name}</button>)}
   <div>
     <button type="button" disabled={waiting} className="secondary" onClick={()=>answer(false)}>{uiText("Cancel")}</button>
     {!box.accounts.length&&<button disabled={waiting} type="submit" className="pill">{box.kind==='leave'?'Leave page':uiText("OK")}</button>}
   </div>
 </form>
}

function Stage({frame,state,send,name,readOnly}:{frame?:WatchFrame;state:WatchState;send:Send;name:string;readOnly?:boolean}){
 const region=useRef<HTMLDivElement>(null)
 const stage=useRef<HTMLImageElement>(null)
 const moving=useRef(0)
 const drag=useRef<{id:number;x:number;y:number} | undefined>(undefined)
 const acknowledged=useRef(0)
 const [address,edit]=useState<string>()
 const tab=state.tabs.find(t=>t.id===state.tab)
 useLayoutEffect(()=>{
   if(!frame)return
   const image=stage.current!
   const loaded=()=>{
     if(acknowledged.current!==frame.seq){
       acknowledged.current=frame.seq
       send({type:'ack',seq:frame.seq})
     }
   }
   if(image.complete)loaded()
   else{
     image.addEventListener('load',loaded)
     image.addEventListener('error',loaded)
     return ()=>{image.removeEventListener('load',loaded); image.removeEventListener('error',loaded)}
   }
 },[frame,send])
 const mine=state.mine&&state.owner==='person'&&state.epoch!==undefined&&!readOnly
 const waiting=state.mine&&state.owner==='waiting'
 const other=state.owner!=='bot'&&!state.mine
 const locked=!!state.dialog||!mine
 const release=(id?:number,at?:{x:number;y:number})=>{
   const current=drag.current
   if(!current || (id!==undefined && id!==current.id))return
   drag.current=undefined
   send({type:'up',x:at?.x??current.x,y:at?.y??current.y})
 }
 useLayoutEffect(()=>{ if (!frame) release() },[!!frame])
 useLayoutEffect(()=>{
   const hidden=()=>{if(document.hidden)release()}
   document.addEventListener('visibilitychange',hidden)
   return ()=>{document.removeEventListener('visibilitychange',hidden);release()}
 },[send,locked])
 useLayoutEffect(()=>{
   const el=region.current!
   const resize=new ResizeObserver(()=>{
     send({type:'view',width:el.clientWidth,height:el.clientHeight,scale:devicePixelRatio})
   })
   resize.observe(el)
   return ()=>resize.disconnect()
 },[send])
 useEffect(()=>{edit(undefined)},[state.tab,state.epoch])
 const point=(x:number,y:number)=>{
   const r=stage.current!.getBoundingClientRect()
   const fraction=(value:number)=>Math.min(1,Math.max(0,value))
   return {x:fraction((x-r.left)/r.width),y:fraction((y-r.top)/r.height)}
 }
 return <>
   <div className="watch-control">
     <span className="ellipsis" role="status">{mine?'You have control':waiting?'Waiting for control…':other?'Another viewer has control':state.ask||'Watching '+name}</span>
     {mine&&<Button icon={Copy} plain label={uiText("Copy selection")} onClick={()=>send({type:'copy'})}/>}
     {!state.follow&&<button className="secondary" onClick={()=>send({type:'follow'})}>Follow {name}</button>}
     {!readOnly&&<button className={mine||waiting?'secondary':'pill'} disabled={other}
       onClick={()=>send({type:mine||waiting?'give':'take'})}>
       {mine||waiting?<Check size={15}/>:<Hand size={15}/>}{uiText(mine?'Give back':waiting?'Cancel':'Take control')}
     </button>}
   </div>
   {state.tabs.length>1&&<div className="watch-tabs" aria-label={uiText("Live browser tabs")}>
     {state.tabs.map(t=><button key={t.id} className="secondary" aria-pressed={state.tab===t.id} title={t.url} onClick={()=>send({type:'tab',id:t.id})}>
       <span className="ellipsis">{t.title||t.url||'Untitled tab'}</span></button>)}
   </div>}
   <form className="browser-toolbar" onSubmit={e=>{
     e.preventDefault()
     const url=addressURL(address??tab?.url??'')
     if(!url||locked)return
     send({type:'go',url});edit(undefined)
   }}>
     {mine&&<>
       <Button plain label={uiText("Back")} icon={ArrowLeft} disabled={locked} onClick={()=>send({type:'nav',action:'back'})}/>
       <Button plain label={uiText("Forward")} icon={ArrowRight} disabled={locked} onClick={()=>send({type:'nav',action:'forward'})}/>
       <Button plain label={uiText("Reload")} icon={RotateCw} disabled={locked} onClick={()=>send({type:'nav',action:'reload'})}/>
     </>}
     <div className="browser-address">
       <input aria-label={uiText("Live page address")} readOnly={locked} value={address??tab?.url??''} spellCheck={false} autoComplete="off"
         onFocus={e=>e.currentTarget.select()} onChange={e=>edit(e.currentTarget.value)} onBlur={()=>edit(undefined)}/>
     </div>
   </form>
   <div className="watch-viewport" ref={region}>
     {frame?<img ref={stage} draggable={false} src={frame.image} alt={name+'’s live browser'} tabIndex={mine?0:-1}
       onPointerDown={e=>{if(locked||e.button!==0||drag.current)return;e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);const at=point(e.clientX,e.clientY);drag.current={id:e.pointerId,...at};send({type:'down',...at})}}
       onPointerUp={e=>release(e.pointerId,point(e.clientX,e.clientY))}
       onPointerCancel={e=>release(e.pointerId)}
       onLostPointerCapture={e=>release(e.pointerId)}
       onPointerMove={e=>{if(!locked&&performance.now()-moving.current>25){moving.current=performance.now();const at=point(e.clientX,e.clientY);if(drag.current?.id===e.pointerId)drag.current={id:e.pointerId,...at};send({type:'move',...at})}}}
       onWheel={e=>{if(!locked)send({type:'scroll',...point(e.clientX,e.clientY),dx:e.deltaX,dy:e.deltaY})}}
       onKeyDown={e=>{
         if(locked||e.nativeEvent.isComposing)return
         if(e.key==='Tab'&&e.shiftKey)return
         if(e.metaKey||e.ctrlKey){
           if(!['c','a'].includes(e.key.toLowerCase()))return
           e.preventDefault();send({type:e.key.toLowerCase()==='a'?'select_all':'copy'});return
         }
         if(e.altKey||e.key==='Escape'||['Shift','Control','Meta'].includes(e.key))return
         e.preventDefault()
         send(Array.from(e.key).length===1?{type:'text',text:e.key}:{type:'key',key:e.key})
       }} onPaste={e=>{if(locked)return;e.preventDefault()
         const text=e.clipboardData.getData('text/plain')
         if(text.length>4096||new TextEncoder().encode(text).length>8192)return toast('Paste a smaller selection.')
         if(text)send({type:'text',text})
       }}/>:
       <div className="screen-placeholder"><Spinner/>{uiText("Connecting to the page…")}</div>}
     {state.dialog&&mine&&<PagePrompt key={state.dialog.id} box={state.dialog} send={send}/>}
   </div>
 </>
}

function LiveBrowser({bot,t,settings}:{bot:Bot;t:Thread;settings:()=>void}){
 const [id]=useState(()=>crypto.randomUUID())
 const chatOnly=useHQ(s=>s.key!==keyFor(bot.id))
 const readOnly=useHQ(s=>s.host?.readOnly)
 const [sessions,show]=useState<BrowserSession[]>()
 const [state,set]=useState<WatchState>()
 const stateRef=useRef<WatchState>(undefined)
 const [frame,draw]=useState<WatchFrame>()
 const [error,fail]=useState('')
 const [warning,warn]=useState('')
 const [waiting,join]=useState('')
 const stop=useCallback(()=>{void call({action:'close',id}).catch(()=>{})},[id])
 useLiveTool('browser',!!waiting&&!error,()=>{stop();if(get().modal==='watchBrowser')modal()})
 useEffect(()=>{
   let visible=true
   const off=window.hq.listen(e=>{
     if(e.kind!=='watch'||e.id!==id)return
     if('sessions'in e)show(e.sessions)
     if('state'in e){
       if(stateRef.current?.tab!==e.state.tab||stateRef.current?.epoch!==e.state.epoch)draw(undefined)
       stateRef.current=e.state;set(e.state)
     }
     if('frame'in e&&visible)draw(e.frame)
     if('ended'in e){fail(e.ended);set(undefined);draw(undefined);stateRef.current=undefined}
     if('copied'in e&&e.copied)void copy(e.copied)
     if('warning'in e)warn(e.warning)
   })
   void call({id,action:'start',profile:bot.id,sid:t.sid,chatOnly}).catch(e=>fail(errorText(e)))
   const unobserve=viewerVisibility(next=>{
     visible=next
     if(!next)draw(undefined)
     void call({id,action:'visibility',visible:next}).catch(()=>{})
   })
   return ()=>{unobserve();off();stop()}
 },[id,bot.id,t.sid,chatOnly,stop])
 const send=useCallback((input:WatchInput)=>{
   void call({id,action:'send',input,epoch:state?.epoch,tab:state?.tab}).catch(()=>warn('The browser could not accept that action.'))
 },[id,state?.tab,state?.epoch])
 if(error)return <p className="dialog-body" role="alert">{errorWords(error)}</p>
 if(!sessions||waiting&&!state)return <div className="progress"><Spinner/>Connecting to {bot.name}…</div>
 if(state)return <>
   {warning&&<p role="alert" className="browser-warning">{warning}</p>}
   <Stage name={bot.name} frame={frame} state={state} send={send} readOnly={readOnly}/>
 </>
 return <div className="dialog-body">
   <Section title={uiText("Browsers")}>
     {!sessions.length&&<p className="settings-note" role="status">No browser is running for this chat. You can leave this open while {bot.name} starts browsing.</p>}
     {sessions.map(s=><Row icon={Eye} key={s.id} action={()=>{join(s.id);void call({id,action:'join',session:s.id}).catch(e=>fail(errorText(e)))}}
       detail={s.ask||[s.driver===t.sid?'This chat':'',s.active?'Active':'Idle'].filter(Boolean).join(' · ')}>
         {s.url?new URL(s.url).host:bot.name+'’s browser'}
       </Row>)}
   </Section>
   <Row icon={Settings2} action={settings}>{uiText("Browser settings")}</Row>
 </div>
}

/** The same settings from Bot info, with no browser open. */
export function BrowserProfile({bot}:{bot:Bot}){
 const resource=useResource(()=>window.hq.call('watchConfig',{profile:bot.id}),[bot.id])
 const data=resource.value
 return <Dialog header label={uiText("Profile and Window")} className="watch-dialog browser-profile">
   <Feedback {...resource}/>
   {data&&(data.setup!=='ready'?<BrowserSetup data={data}/>:<ChangeProfile bot={bot} initial={data}/>)}
 </Dialog>
}

export function WatchBrowser({bot,t}:{bot:Bot;t:Thread}){
 const [attempt,retry]=useState(0)
 const [editing,configure]=useState(false)
 const resource=useResource(()=>window.hq.call('watchConfig',{profile:bot.id}),[bot.id,attempt])
 const data=resource.value
 const reload=()=>{configure(false);retry(n=>n+1)}
 return <Dialog header label={'Watch '+bot.name+'’s browser'} className="screen-dialog watch-dialog"
   footer={editing?undefined:<button className="secondary" onClick={reload}><RefreshCw size={15}/>{uiText("Reconnect")}</button>}>
   <Feedback {...resource}/>
   {data&&data.setup!=='ready'?<BrowserSetup data={data}/>:data&& (editing?<ChangeProfile bot={bot} initial={data} back={reload}/>:<LiveBrowser bot={bot} t={t} key={attempt} settings={()=>configure(true)}/>)}
 </Dialog>
}
