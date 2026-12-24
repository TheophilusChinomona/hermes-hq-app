import { thisComputer } from '../../shared/computer'
import { uiText } from '../../shared/localization'
import {workSymbols} from '../WorkSymbols'
import {ordinaryChat} from '../../shared/sessionVisibility'
import {useState} from 'react'
import {ArrowDown,ArrowUp,X} from 'lucide-react'
import {Button,Dialog,Feedback,useResource} from '../ui'
import {get,useHQ} from '../../store'
import {actionNames,botTargets,createAction,jobKey,liveKinds,presets,quickColors,quickSizes,routineIssue,stepIssue,stepKinds,tag,verifiedLink,
 type QuickAction,type QuickKind,type QuickStep} from '../../shared/quickActions'
import {destinations,workPages} from '../../workspace'
import {isOpenClaw} from '../../shared/availability'
import {tileName} from '../../shared/tiles'
import {storedId,string} from '../../shared/identity'
import {folderHint} from '../../shared/folderPreferences'
import {Choices,FolderChoice,MessageOptions,ProjectChoice,type FormProps} from './FavoriteFields'
import {copyForGateway,favoriteSize,gatewayIssue,visibleFavoriteTile} from './targets'
import {TaskOptions} from './TaskOptions'
import {savedSession,safeSummary} from './savedSession'

export function Gallery({profile,page,edit,add,close}:{profile:string;page:string;edit:(a:QuickAction)=>void;add:(a:QuickAction[])=>void;close:()=>void}){
 const [query,search]=useState('')
 const claw=useHQ(s=>isOpenClaw(s.host))
 const make=(kind:QuickKind)=>({...createAction(kind,page,profile),gatewayId:get().host?.gatewayId})
 return <Dialog label={uiText("Add to Favorites")} className="qa-dialog" onClose={close}>
 <div className="dialog-body qa-form">
 <input type="search" data-focus aria-label={uiText("Find an action")} placeholder={uiText("Find an action")} value={query} onChange={e=>search(e.target.value)}/>
 {!query && <><h3>{uiText("Starter sets")}</h3><div className="qa-options">
 {Object.entries(presets).map(([name,kinds])=><button className="secondary" key={name} title={kinds.map(k=>actionNames[k]).join(', ')}
 onClick={()=>add(kinds.map(make))}>{name}</button>)}</div></>}
 {[false,true].map(live=>{
  const kinds=(Object.keys(actionNames) as QuickKind[]).filter(k=>liveKinds.has(k)===live && !(claw && k==='limits') && (actionNames[k]+' '+k+(k==='limits'?' allowance quota reset':'')).toLowerCase().includes(query.toLowerCase().trim()))
  return !!kinds.length && <div key={String(live)}><h3>{live?'Live cards':uiText("Quick Actions")}</h3><div className="qa-options">
    {kinds.map(k=><button className="secondary" key={k} onClick={()=>edit(make(k))}>{actionNames[k]}</button>)}
  </div></div>
 })}
 </div></Dialog>
}

function Target({a,set}:{a:QuickStep;set:(next:Partial<QuickStep>)=>void}){
 const bots=useHQ(s=>s.bots)
 const {kind}=a
 const job=kind==='run-job'||kind==='job-card'
 const profile=a.bot||jobKey(a)?.profile
 return <>
 {(botTargets.has(kind)||kind==='files-folder') && <Choices label={uiText("Bot")} items={bots.filter(b=>!b.members&&!b.hidden).map(b=>[b.id,b.name+' · @'+b.id])}
   value={profile} change={bot=>set({bot,botName:bots.find(b=>b.id===bot)?.name,...(job?{job:undefined,jobName:undefined}:{}),
    ...(kind==='chat-session'?{sessionId:undefined,sessionTitle:undefined}:{}),
    ...(kind==='new-chat'?{project:undefined,projectId:undefined,projectName:undefined}:{}),
    ...(kind==='files-folder'?{folderPath:undefined,folderName:undefined}:{})})}/>}
 {job && profile && <Jobs key={profile} a={a} set={set} profile={profile}/>}
 {kind==='slash-command' && <label>{uiText("Command")}<input value={a.command||''} onChange={e=>set({command:e.target.value})} placeholder="/help"/></label>}
 {(kind==='send'||kind==='new-chat'|| kind==='quick-ask'||kind==='inline-ask' ) &&
 <label>{kind==='send'?uiText("Message"):'Starter text'}<textarea rows={3} placeholder={uiText("Write a message")} value={a.message||''} onChange={e=>set({message:e.target.value})}/></label>}
 {(kind==='page'||kind==='open-page')&&<Choices label={uiText("Destination")} items={workPages.map(k=>[k,destinations[k].label])} value={a.page} change={page=>set({page,pageName:workPages.includes(page as typeof workPages[number])?destinations[page as typeof workPages[number]].label:''})}/>}
 {(kind==='dashboard-tile'||kind==='open-tile')&&<TileChoice a={a} set={set}/>}
 </>
}
function Jobs({a,set,profile}:{a:QuickStep;profile:string;set:(next:Partial<QuickStep>)=>void}){
 const req=useResource(()=>window.hq.rpc(profile,'cron.manage',{action:'list',include_disabled:true}),[profile])
 const items=req.value?.jobs||[]
 return <><Choices label={uiText("Job")} value={a.job} empty={a.kind==='job-card'?'All upcoming jobs':uiText("Choose a job")} items={items.map(j=>[profile+'|'+j.job_id,j.name||j.job_id])}
  change={job=>set({job:job||undefined,jobName:items.find(j=>profile+'|'+j.job_id===job)?.name})}/>
 {req.error&&<Feedback loading={false} error={req.error}/>}</>
}
function TileChoice({a,set}:{a:QuickStep;set:(next:Partial<QuickStep>)=>void}){
 const req=useResource(()=>window.hq.call('tiles',{action:'list'}),[])
 const bots=useHQ(s=>s.bots),hidden=useHQ(s=>s.prefs.hiddenArtifacts)
 const pins=req.value?.pins.filter(p=>visibleFavoriteTile(p,bots,hidden))||[]
 return <><Choices label={uiText("Tile")} value={a.pin} items={pins.map(p=>[p.id,tileName(p)])} change={pin=>{
   const found=pins.find(p=>p.id===pin)
   set({pin,pinName:found?tileName(found):''})
 }}/>{req.error&&<Feedback loading={false} error={req.error}/>}</>
}
function MoreTargets({a,set}:FormProps){
 const bots=useHQ(s=>s.bots)
 const value=useResource(async()=>{
   if(a.kind==='chat-session'&&a.bot){
     const [result,live]=await Promise.all([
       window.hq.call('sessions',{profile:a.bot,scope:'stored'}),
       window.hq.call('sessions',{profile:a.bot,scope:'live'}).catch(()=>undefined),
     ])
     const choices=new Map<string,string>()
     const rows=[...result.sessions,...(live?.sessions||[])]
     if(a.sessionId&&!rows.some(s=>storedId(s)===a.sessionId)){
       const current=await savedSession(a.bot,a.sessionId)
       if(current)rows.unshift(current)
     }
     for(const s of rows){
       const id=storedId(s)
       if(id&&ordinaryChat(s))choices.set(id,safeSummary(s.title)||id)
     }
     return Array.from(choices,([id,name])=>({id,name}))
   }
   if(a.kind==='dashboard-page')return (await window.hq.call('tiles',{action:'list'})).pages
   if(a.kind==='goal')return ((await window.hq.call('tasks',{profile:'default'})).goals||[]).map(g=>({id:g.id,name:g.title}))
   if(a.kind==='kanban' && a.bot)return (await window.hq.call('agentBoard',{profile:a.bot})).boards.map(b=>({id:b.slug,name:b.name}))
   return []
 },[a.kind,a.bot])
 const options:[string,string][]=(value.value||[]).map(item=>[item.id,item.name])
 const title=(v:string)=>options.find(([id])=>id===v)?.[1]
 return <>
 {value.error&&<Feedback loading={false} error={value.error}/>}
 {a.kind==='link'&&<label>{uiText("Web address")}<input type="url" value={a.url||''} onChange={e=>set({url:e.target.value})} placeholder="https://"/></label>}
 {a.kind==='limits'&&<p>{uiText("Show the current Bot’s plan allowances and reset times. Open the card for details.")}</p>}
 {a.kind==='usage'&&<Choices label={uiText("Period")} items={[7,30,90,365].map(d=>[String(d),d+' days'])} value={String(a.days||7)} change={d=>set({days:Number(d)||7})}/>}
 {a.kind==='chat-session'&&<Choices label={uiText("Conversation")} items={options} value={a.sessionId} change={id=>set({sessionId:id,sessionTitle:title(id)})}/>}
 {a.kind==='goal'&&<Choices label={uiText("Goal")} items={options} value={a.goalId} change={id=>set({goalId:id,goalName:title(id)})} empty="First active goal"/>}
 {a.kind==='dashboard-page'&&<Choices label={uiText("Tile page")} items={options} value={a.dashboardPageId} change={id=>set({dashboardPageId:id,dashboardPageName:title(id)})}/>}
 {a.kind==='group-chat'&&<Choices label={uiText("Group")} items={bots.filter(b=>b.members).map(b=>[b.id,b.name])} value={a.roomKey}
  change={roomKey=>set({roomKey,roomName:bots.find(b=>b.id===roomKey)?.name})}/>}
 {a.kind==='kanban'&&<><Choices label={uiText("Board")} items={options} empty="Current board" value={a.boardSlug} change={id=>set({boardSlug:id,boardName:title(id)})}/>
 <label>Column filter<input value={a.columnStatus||''} onChange={e=>set({columnStatus:e.target.value})} placeholder={uiText("All columns")}/></label></>}
 {(a.kind==='prompt'||a.kind==='send')&&<MessageOptions a={a} set={set}/>}
 {(a.kind==='tasks'||a.kind==='add-task')&&<TaskOptions a={a} set={set}/>}
 {a.kind==='files-folder'&&<FolderChoice key={a.bot} a={a} set={set}/>}
 {a.kind==='new-chat'&&a.bot&&<ProjectChoice key={a.bot} a={a} set={set}/>}
 {a.kind==='quick-ask'&&<label className="qa-toggle"><input type="checkbox" checked={a.flag!==false} onChange={e=>set({flag:e.target.checked})}/>{uiText("Open chat by default")}</label>}
 {a.kind==='new-chat'&&<label className="qa-toggle"><input type="checkbox" checked={!!a.flag} onChange={e=>set({flag:e.target.checked})}/>{uiText("Review and send the first message")}</label>}
 </>
}
function Steps({a,set}:FormProps){
 const steps=a.steps??[]
 const profile=useHQ(s=>s.workspace?.profile||s.active)
 function patch(i:number,fields:Partial<QuickStep>){set({steps:steps.with(i,{...steps[i],...fields})})}
 return <><h3>{uiText("Steps")}</h3>
 {steps.map((step,i)=><fieldset key={step.id}><legend>Step {i+1}</legend>
 <div className="qa-buttons"><strong>{tag(step)}</strong>
 <Button plain label={uiText("Move step up")} icon={ArrowUp} disabled={!i} onClick={()=>{const list=[...steps];list.splice(i-1,0,...list.splice(i,1));set({steps:list})}}/>
 <Button plain label={uiText("Move step down")} icon={ArrowDown} disabled={i===steps.length-1} onClick={()=>{const list=[...steps];list.splice(i+1,0,...list.splice(i,1));set({steps:list})}}/>
 <Button plain label={uiText("Remove step")} icon={X} onClick={()=>set({steps:steps.filter(x=>x.id!==step.id)})}/></div>
 <Target a={step} set={fields=>patch(i,fields)}/></fieldset>)}
 <label>{uiText("Add step")}<select value="" onChange={e=>{if(e.target.value)set({steps:[...steps,{id:crypto.randomUUID(),kind:e.target.value,bot:profile}]})}}>
 <option value="">{uiText("Choose an action")}</option>
 {stepKinds.map(kind=><option key={kind} value={kind}>{tag({id:'',kind})}</option>)}
 </select></label></>
}
export function ActionEditor({source,close,save}:{source:QuickAction;close:()=>void;save:(item:QuickAction)=>void}){
 const [a,edit]=useState(()=>source.kind==='files-folder'&&!source.bot&&source.folderPath?{...source,bot:'default'}:source)
 const [existing]=useState(()=>get().prefs.quickBoard.tiles.some(t=>t.id===source.id))
 const [error,fail]=useState('')
 const set=(changes:Partial<QuickAction>)=>{edit(current=>({...current,...changes}));fail('')}
 const {pages}=useHQ(s=>s.prefs.quickBoard)
 const host=useHQ(s=>s.host)
 const mismatch=gatewayIssue(a,host?.gatewayId,useHQ(s=>s.quickNativeGateway))
 const gateway=host?.gatewayName||thisComputer(host?.platform)
 if(mismatch)return <Dialog label={uiText("Review gateway")} className="qa-dialog" onClose={close} header
   footer={<><button className="secondary" data-focus onClick={close}>{uiText("Cancel")}</button>
    <button className="primary" disabled={!host?.gatewayId||!!a.unreadable} onClick={()=>edit(copyForGateway(a,host!.gatewayId!))}>{uiText("Review a copy")}</button></>}>
   <div className="dialog-body qa-form"><strong>{a.name}</strong>
    <p>This Favorite belongs to another gateway. Choose new targets for {gateway} before saving a copy. The original will stay unchanged.</p></div>
 </Dialog>
 function submit(){
   if(existing&&!get().prefs.quickBoard.tiles.some(t=>t.id===source.id))return fail('This action was removed. Close and review the current page.')
   const profiles=get().bots.filter(b=>!b.members&&!b.hidden).map(b=>b.id)
   const issue=stepIssue(a,profiles) || (a.kind==='routine'&&routineIssue(a.steps??[],profiles))
   if(issue)return fail(issue)
   if(!a.name.trim())return fail('Name this action.')
   if(a.kind==='link'&&!verifiedLink(a.url))return fail('Enter a complete web address without sign-in details.')
   if(a.kind==='chat-session'&&!a.sessionId || a.kind==='group-chat'&&!a.roomKey || a.kind==='dashboard-page'&&!a.dashboardPageId)return fail('Choose a destination.')
   if(gatewayIssue(a,get().host?.gatewayId,get().quickNativeGateway))return fail('Review this gateway before saving.')
   if(a.kind==='files-folder'&&(!a.bot||!folderHint(a.folderPath)))return fail('Choose a Bot and an absolute folder path.')
   if(a.kind==='prompt'){
     const prompt=a.promptId?get().prefs.snippets.find(p=>p.id.toLowerCase()===a.promptId!.toLowerCase())?.text:a.message
     if(!prompt?.trim())return fail('Choose an available prompt or write a message.')
   }
   save({...a,name:a.name.trim()})
 }
 return <Dialog label={'Edit '+tag(a)} className="qa-dialog" onClose={close} header
  footer={<><button className="secondary" onClick={close}>{uiText("Cancel")}</button><button className="primary" onClick={submit}>{uiText("Save action")}</button></>}>
  <div className="dialog-body qa-form">
   <label>Action name<input data-focus value={a.name} maxLength={80} onChange={e=>set({name:e.target.value})}/></label>
   {a.gatewayId&&<p>Gateway · {gateway}</p>}
   {a.kind==='routine'?<Steps a={a} set={set}/>:<><Target a={a} set={set}/><MoreTargets a={a} set={set}/></>}
   <div className="qa-pair">
    <Choices label={uiText("Page")} items={pages.map(p=>[p.id,p.name])} value={a.pageId||'main'} change={v=>set({pageId:v||'main'})}/>
    <Choices label={uiText("Size")} items={Object.entries(quickSizes)} value={favoriteSize(a)}
      change={size=>set({size:(size||'small') as QuickAction['size'],wide:['wide','large','banner','extra-large'].includes(size),short:size==='mini'})}/>
    <Choices label={uiText("Color")} items={quickColors.map(c=>[c,c[0].toUpperCase()+c.slice(1)])} value={a.color} change={color=>set({color:color||'accent'})}/>
    <Choices label={uiText("Icon")} items={workSymbols} value={a.symbol} change={symbol=>set({symbol:symbol||'bolt.fill'})}/>
   </div>
   {error&&<Feedback loading={false} error={string(error)}/>}
  </div>
 </Dialog>
}
