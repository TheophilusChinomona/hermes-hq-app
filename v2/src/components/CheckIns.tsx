import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import {localMainBot} from '../shared/mainBot'
import {useState,useEffect,useRef} from 'react'
import {RefreshCw} from 'lucide-react'
import {atLeast,fieldIssue,usageLabel,checkFields,checkGroups,paces,pluginName,pluginSource,quiet,type CheckRequest,type CheckValue,type CheckField,type CheckOverview} from '../shared/checkins'
import {errorText} from '../shared/identity'
import {modal,selectBot,startDraft,useHQ} from '../store'
import {Button,Feedback,Row,Section,Select,Toggle,useResource} from './ui'
import type {FeatureProps} from './agent/AgentHub'
import {InstallPlugin} from './agent/InstallPlugin'
import './checkIns.css'
const clock=(date:string)=>Number.isFinite(Date.parse(date))?new Date(date).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}):''

export function CheckIns({bot,protect,leave,go,focus}:FeatureProps & {focus?:string}){
 const profile=bot.id
 const bots=useHQ(s=>s.bots)
 const mainId=useHQ(localMainBot)
 const main=bots.find(b=>b.id===mainId&&!b.members&&!b.hidden&&!b.gatewayReadOnly)
 const groupForFocus=Object.keys(checkGroups).find(group=>checkGroups[group].some(field=>field.name===focus)) ?? ''
 const [page,setPage]=useState(groupForFocus)
 useEffect(()=>setPage(groupForFocus),[focus,groupForFocus])
 const section=useRef<HTMLDivElement>(null)
 const [installed,found]=useState(false)
 function visit(group:string){
  setPage(group)
  requestAnimationFrame(()=>{section.current?.focus();section.current?.scrollIntoView({block:'start'})})
 }
 const enabled=useHQ(s=>!s.host?.readOnly && s.status==='online')
 const data=useResource(()=>window.hq.call('checkins',{profile,action:'overview'}),[profile])
 const [pending,edit]=useState<Record<string,CheckValue>>({})
 const [fresh,update]=useState<CheckOverview>()
 const [notice,say]=useState(''),[error,fail]=useState('')
 const [busy,wait]=useState(false)
 const [stale,conflict]=useState(false)
 const [review,confirm]=useState(false)
 const active=fresh??data.value
 useEffect(()=>{
  if(!data.error||!enabled||active)return
  let current=true
  void window.hq.call('managePlugin',{action:'summary',profile}).then(report=>{
    if(current)found(!!report.plugins?.some(p=>p.name===pluginName))
  }).catch(()=>{})
  return ()=>{current=false}
 },[profile,enabled,data.error,active])
 const dirty=Object.keys(pending).length>0
 useEffect(()=>{
  if(!dirty&&!busy)return
  protect('setting edit')
  return ()=>protect()
 },[dirty,busy,protect])
 function reload(){
  conflict(false);edit({});update(undefined);confirm(false);say('');fail('');data.reload()
 }
 if(!active)return <><Feedback loading={data.loading} error={data.error} reload={reload}/>
   {!!data.error&&<Section title={uiText("Check-ins")}>
    <Row detail="Check-ins require the Hermes HQ Proactivity plugin for this Bot. If you just installed the plugin, check its status before installing again." action={()=>go('extensions')}>{uiText("Review installed plugins")}</Row>
    {main&&enabled&&installed&&<Row detail={uiText("Opens a draft for review if Hermes needs to restart after installation.")}
      action={()=>leave(()=>startDraft(main.id,'Please check whether Hermes needs a restart to finish installing Proactivity for @'+profile+'. Ask me before restarting.'))}>
      {uiText("Ask")} {main.name} to Restart Hermes
    </Row>}
    {!installed&&<InstallPlugin profile={profile} source={pluginSource} done={()=>{found(true);reload()}}/>}
   </Section>}</>
 const {status,items,history}=active
 const values={...status.settings,...pending}
 const old=!atLeast(status.version,'0.6.0-beta.6')
 const locked=busy||!enabled||old||stale
 const pause=atLeast(status.version,'0.8.0-beta.1')
 function patch(changes:Record<string,CheckValue>){
   const next={...pending}
   for(const [key,value] of Object.entries(changes)){
     if(JSON.stringify(value)===JSON.stringify(status.settings[key]))delete next[key]
     else next[key]=value
   }
   edit(next);say('');fail('');confirm(false)
 }
 async function run(request:CheckRequest,ack:string){
   if(locked)return
   fail('');say('');wait(true)
   try{
    const result=await window.hq.call('checkins',request)
    update(result);edit({});say(ack);confirm(false)
   }catch(e){
    fail(errorText(e))
    if(request.action==='change'||request.action==='now')conflict(true)
   }finally{wait(false)}
 }
 // An invalid value is the person's to correct. Only a failed request needs a reload.
 function issueIn(changes:Record<string,CheckValue>){
   for(const f of checkFields)if(Object.hasOwn(changes,f.key)){
     const issue=fieldIssue(f,changes[f.key])
     if(issue)return issue
   }
   return ''
 }
 function save(changes:Record<string,CheckValue>){
   const issue=issueIn(changes)
   if(issue)return fail(issue)
   const before=Object.fromEntries(Object.keys(changes).map(key=>[key,status.settings[key]]))
   void run({profile,action:'change',changes,before,version:status.version},'Saved for '+bot.name+'.')
 }
 function field(f:CheckField){
   if(f.main&&profile!=='default'||f.since&&!atLeast(status.version,f.since))return null
   if(f.key==='gbrain_enabled'&&!status.available&&!values[f.key])return null
   const value=values[f.key],set=(v:CheckValue)=>patch({[f.key]:v})
   const disabled=locked||f.key==='gbrain_enabled'&&!status.available&&!value
   if(f.kind==='bots' && Array.isArray(value)){
    if(!values.watch_all_bots)return null
    const others=bots.filter(b=>b.id!=='default'&&!b.members&&!b.hidden)
    const names=[...new Set([...others.map(b=>b.id),...value])]
    return names.length>0&&<div key={f.key} className="check-members"><p>{f.name}</p>
    {names.map(id=><Row key={id} right={<Toggle disabled={disabled} label={'Watch '+id} on={value.includes(id)} change={on=>set(on?[...value,id]:value.filter(key=>key!==id))}/>}>{others.find(b=>b.id===id)?.name||id}</Row>)}
    <small>{uiText("If none are selected, Hermes chooses the team using its current defaults.")}</small></div>
   }
   if(f.kind==='text')return <label key={f.key} className="check-note">{f.name}
    <textarea aria-label={f.name} rows={2} maxLength={2000} value={String(value)} disabled={disabled} onChange={e=>set(e.target.value)}/></label>
   const options=f.options?Object.entries(f.options).filter(([k])=>k!=='page'||pause):[]
   if(options.length&&!options.some(([k])=>k===String(value)))options.push([String(value),String(value)])
   const control=typeof value==='boolean'?<Toggle disabled={disabled} label={f.name} on={value} change={set}/>:
    f.kind==='time'?<input type="time" aria-label={f.name} value={String(value)} disabled={disabled} onChange={e=>set(e.target.value)}/>:
    f.range?<input type="number" aria-label={f.name} min={f.range[0]} max={f.range[1]} value={Number(value)} disabled={disabled} onChange={e=>set(+e.target.value)}/>:
    <fieldset disabled={disabled}><Select label={f.name} value={String(value)} options={options} change={v=>set(typeof value==='number'?Number(v):v)}/></fieldset>
   return <Row key={f.key} right={control} detail={f.description}>{f.name}</Row>
 }
 function chat(){leave(()=>{modal();void selectBot(profile)})}
 const clashes=[['morning_checkin','checkin_time','Morning'],['midday_checkin','midday_time','Midday'],['evening_lookahead','evening_time','Evening']].filter(([on,time])=>values[on]&&quiet(String(values[time]),String(values.quiet_start),String(values.quiet_end)))
 return <div className="check-ins" ref={section} tabIndex={-1} aria-label={page||uiText("Check-ins")}>
 {page?<Section title={bot.name+' · '+page}>
   <Row action={()=>visit('')}>{uiText("Back to Check-ins")}</Row>
 </Section>:<><Section title={bot.name+' · Check-ins'} action={<Button data-page-refresh label={uiText("Refresh check-ins")} icon={RefreshCw} plain disabled={busy||dirty&&!stale} onClick={reload}/>}>
   <Row detail={'Proactivity '+status.version+(status.zone?' · '+status.zone:'')} right={<Toggle on={!!values.enabled} disabled={locked} label={uiText("Enable check-ins")} change={enabled=>patch({enabled})}/>}>{uiText("Enable check-ins")}</Row>
   {old&&<Row action={()=>go('extensions')}>{uiText("Update Proactivity to use these settings")}</Row>}
   <p className="check-info">This Bot can read recent chats and connected apps using its configured model. It can suggest work for you to review. It won’t send messages to other people or book anything for you.</p>
   {status.settings.enabled&&<Row detail={[status.summary,status.note].filter(Boolean).join(' · ')}>
    {status.paused?'Paused until '+clock(String(status.settings.paused_until)):status.settings.autonomy_mode==='observe'?'Tracking quietly':status.next?'Next check-in · '+clock(status.next):'No scheduled check-in'}
   </Row>}
   {status.settings.enabled&&<Row detail={usageLabel(status)} right={<div className="check-buttons">
    {pause&&<button className="secondary" disabled={locked||dirty} onClick={()=>save({paused_until:status.paused?'':'tomorrow'})}>{status.paused?uiText("Resume"):'Pause until tomorrow'}</button>}
    <button className="secondary" disabled={locked||dirty} onClick={()=>void run({action:'now',profile},'Check-in started.')}>{uiText("Check in now")}</button>
   </div>}>{status.pending} open</Row>}
   {!!status.problem&&<Row right={status.retry?<button className="secondary" disabled={locked||dirty} onClick={()=>void run({action:'retry',profile},'Schedule checked.')}>{uiText("Retry schedule")}</button>:undefined}>{status.problem}</Row>}
 </Section></>}
 {(dirty||error||notice||busy)&&<div className="check-save">
  {error&&<p role="alert" className="error">{errorWords(error)}</p>}
  {notice&&<p role="status">{notice}</p>}
  {busy&&<small role="status">Checking with {bot.name}…</small>}
  {stale?<button className="secondary" onClick={reload}>{uiText("Reload saved settings")}</button>:dirty&&<>
   {review&&<div><strong>Review for {bot.name}</strong><ul>{Object.entries(pending).map(([k,v])=>{
     const f=checkFields.find(f=>f.key===k)!
     return <li key={k}>{f.name} · {f.options?.[String(v)]||(Array.isArray(v)?v.join(', ')||uiText("Default"):typeof v==='boolean'?v?uiText("On"):uiText("Off"):String(v)||'Cleared')}</li>
   })}</ul></div>}
   <div className="check-buttons">
    <button className="secondary" disabled={busy} onClick={()=>{edit({});confirm(false)}}>{uiText("Discard")}</button>
    <button className="primary" disabled={locked} onClick={()=>{const issue=issueIn(pending);if(issue)fail(issue);else if(review)save(pending);else confirm(true)}}>{review?'Save for '+bot.name:uiText("Review changes")}</button>
   </div>
  </>}
 </div>}
 {!page&&<>
 {items.length>0&&<Section title={uiText("Open items")}>
   {items.map(item=><Row key={item.kind+'|'+item.id} detail={[item.urgent?'Time-sensitive':'',clock(item.due||''),item.detail].filter(Boolean).join(' · ')}
     right={<div className="check-buttons">
       {item.kind==='task'||item.draft?<button className="secondary" onClick={chat}>{uiText("Review in chat")}</button>:
       <button disabled={locked||dirty} className="secondary" onClick={()=>item.kind!=='task'&&void run({profile,action:'respond',id:item.id,title:item.title,kind:item.kind,accept:true},'Updated.')}>{item.sent?'Helpful':uiText("Done")}</button>}
       {item.kind!=='task'&&<button disabled={locked||dirty} className="secondary" onClick={()=>item.kind!=='task'&&void run({profile,action:'respond',id:item.id,title:item.title,kind:item.kind,accept:false},'Removed from open items.')}>{uiText("Not this")}</button>}
     </div>}>{item.title}</Row>)}
 </Section>}
 <Section title={<span tabIndex={-1} data-setting-focus="Check-in history">{uiText("History")}</span>} action={<button className="link" onClick={chat}>{uiText("Open chat")}</button>}>
   {history.length?history.map(item=><Row key={item.id} detail={clock(item.when)} right={<small>{item.count} suggestions</small>}>{item.slot.slice(0,1).toUpperCase()+item.slot.slice(1)} · {item.outcome}</Row>):<Row>{uiText("No recent check-ins.")}</Row>}
 </Section>
 {!old&&<Section title={uiText("Check-in settings")}>
   {Object.entries(checkGroups).map(([group,fields])=><Row key={group} action={()=>visit(group)}
     detail={fields.some(f=>Object.hasOwn(pending,f.key))?uiText("Unsaved changes"):undefined}>{group}</Row>)}
 </Section>}
 </>}
 {!old&&Object.entries(checkGroups).filter(([group])=>page===group).map(([group,fields])=><Section key={group} title={group}>
   {group==='Schedule'&&<><Row right={<div className="check-buttons">{Object.entries(paces).map(([p,v])=><button className="secondary" key={p} disabled={locked} onClick={()=>patch(Object.fromEntries(Object.entries(v).filter(([k])=>k!=='evening_lookahead'||atLeast(status.version,'0.7.0-beta.1'))))}>{p}</button>)}</div>}>{uiText("Pace")}</Row>
   <p className="check-info">Times use the gateway clock. Quiet hours delay extra nudges and skip heads-ups. Scheduled check-ins can still arrive.</p>
   {!!clashes.length&&<p className="check-info" role="status">During quiet hours · {clashes.map(c=>c[2]).join(', ')}</p>}</>}
   {fields.map(field)}
 </Section>)}
 </div>
}

