import { computerText } from '../computerText'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import {appMethods,groupPhotoLimit,type GroupState as GroupsStateResult} from '../shared/appGroups'
import type { RoomMember } from '../../vendor/hermes/gateway-contract.generated'
import { GroupFace, pinAction } from './Sidebar'
import {isMuted} from '../shared/notifications'
import {groupPhoto} from '../avatar'
import { errorText, keyFor, linkedMemberName, localMemberProfile, millis } from '../shared/identity'
import { groupActivityText, approvalModes, availableLead, byteCount, decisionAllowed, decisionCard, groupDecision, purposeOf, roomContext, type GroupDecision, type RoomRequest } from '../shared/rooms'
import type { Bot, Thread } from '../shared/types'
import { hasSessionDraft } from '../sessionActions'
import { send,forgetRoom,editBot,setGroupPhoto,muteBot,get, loadChat, modal, selectBot, syncGroups, toast, useHQ } from '../store'
import { ApprovalFacts, ApprovalWhy, JobText } from './ApprovalDetails'
import { Dialog, Feedback, Select, Spinner, Toggle,useResource } from './ui'

const memberProfile = (bot: Bot, id: string) =>
  Object.entries(bot.memberIds ?? {}).find(([, seat])=>seat===id)?.[0] ??
    (bot.members?.includes(id) && !bot.memberIds?.[id] ? id : undefined)
function memberName(bot: Bot, id: string, bots: Bot[]) {
  const profile = memberProfile(bot, id)
  if (!profile) return id
  const linked = linkedMemberName(bot, profile)
  const name = linked || bots.find(b=>b.id===profile&&!b.members)?.name
  const handle = bot.handles?.[profile] || (linked ? '' : profile)
  if (!handle) return linked
  if (!name) return '@' + handle
  const repeated = bots.some(b=>b.id!==profile&&bot.members?.includes(b.id)&&b.name===name)
  return repeated || handle!==profile ? name+' (@'+handle+')' : name
}

const responses = { once: 'Allow once', deny: 'Deny', retry: 'Retry', discard: 'Discard' } as const
export function GroupDecisions({t, chatKey, bot}:{t:Thread;chatKey:string;bot:Bot}){
  const bots=useHQ(s=>s.bots)
  const locked=useHQ(s=>!!s.host?.readOnly||s.status!=='online')||!!t.cachedAt||!!t.readonly
  const [index,choose]=useState(0)
  const [sending,wait]=useState(false)
  const pending=useRef(false)
  const [error,fail]=useState('')
  const [confirm,review]=useState('')
  const [,tick]=useState(0)
  const items=(t.groupActions??[]).map(groupDecision).filter((m):m is GroupDecision=>!!m)
  const item=items.length?items[index%items.length]:undefined
  // A poll may replace a request while a pointer or keyboard activation is
  // on the old button. A replacement needs a new, choice-specific review.
  const fingerprintFor=(action:GroupDecision)=>JSON.stringify([bot.id,bot.roomRevision,action])
  const fingerprint=item&&fingerprintFor(item)
  const [shown,acceptPreview]=useState(fingerprint)
  const replaced=!!shown&&!!fingerprint&&shown!==fingerprint
  useEffect(()=>{
    if(!shown||!fingerprint||sending)acceptPreview(fingerprint)
  },[shown,fingerprint,sending])
  const methods=t.groupMethods??[]
  const expiry=item?.expires
  useEffect(()=>{
    if(!expiry||expiry<=Date.now())return
    const timer=setTimeout(()=>tick(n=>n+1),Math.min(2147483647,expiry-Date.now()+10))
    return ()=>clearTimeout(timer)
  },[expiry])
  const run=async(q:RoomRequest)=>{
    if(pending.current||locked||get().threads[chatKey]?.sid!==q.id)return
    pending.current=true
    wait(true)
    fail('')
    try{
      await window.hq.call('groupControl',q)
      choose(0)
    }catch(e){fail(errorText(e))}
    finally{
      await loadChat(chatKey,true).catch(toast)
      review('')
      pending.current=false
      wait(false)
    }
  }
  const id=t.sid
  if(!id)return null
  const pause=!t.running&&!t.groupActions?.length&&t.groupPause&&methods.includes('groups.continue')?t.groupPause:undefined
  const activity=t.groupActivity?.map(a=>memberName(bot,a.member_id,bots)+(a.tool?' · '+a.tool:''))
  if(t.appGroup&&t.prompts.length)return null
  if(t.appGroup?.reconcile&&!locked){
    const turn=t.appGroup.reconcile
    return <div className="prompt"><p>{t.groupError}</p>
      <button className="secondary" disabled={sending} onClick={async()=>{
        if(pending.current)return
        pending.current=true
        wait(true)
        try{await window.hq.call('appGroup',{id,action:'reconcile',turn});await loadChat(chatKey,true)}
        catch(e){toast(e)}finally{pending.current=false;wait(false)}
      }}>{uiText("Check reply")}</button></div>
  }
  if(t.appGroup?.retry&&!locked){
    const entry=t.appGroup.retry
    return <div className="prompt"><p>{t.groupError||'No member received this message.'}</p>
      <button className="secondary" disabled={sending} onClick={async()=>{
        wait(true)
        try{await window.hq.call('appGroup',{id,action:'retry',entry});await loadChat(chatKey,true)}
        catch(e){toast(e)}finally{wait(false)}
      }}>{uiText("Retry group message")}</button></div>
  }
  if(t.appGroup?.holds.length&&!t.groupError&&!t.running){
    const latest=t.rows.findLast(m=>m.role==='user')
    return <div className="queue"><div><span>Paused · {t.appGroup.holds.map(id=>memberName(bot,id,bots)).join(', ')}</span>
      {!locked&&<button className="link" disabled={t.submitting||!!t.draft||!!t.files.length||!!t.links?.length||!!t.quoted}
        onClick={()=>void send('@all resume',false,undefined,chatKey,false,undefined,latest?.roomThread)}>{uiText("Resume all")}</button>}</div></div>
  }
  if(!item&&!pause&&!t.groupError&&!error&&!t.groupActions?.length){
    return activity?.length?<div className="queue" role="status">{activity.join(', ')}</div>:null
  }
  const allow=(choice:keyof typeof responses)=>!!item&&decisionAllowed(item,choice)&&methods.includes(item.kind==='approval'?'groups.approve':'groups.'+item.kind)
  const choices=(Object.keys(responses) as (keyof typeof responses)[]).filter(allow)
  const confirmChoice=(choice:string)=>JSON.stringify([fingerprint,choice])
  const check=replaced||item?.kind!=='approval'
  const shape=item&&decisionCard(item)
  const member=item&&memberProfile(bot,item.member)
  // A member on another computer has no chat to open here.
  const owner=member&&bots.some(b=>b.id===member&&!b.members)?member:undefined
  return <div className="prompt" role="group" aria-label={uiText("Group requests")}>
    {t.groupError&&<p>{t.groupError}</p>}
    {item?<><h3>{memberName(bot,item.member,bots)} · {shape?.title ? uiText(shape.title) : item.title || (item.kind==='approval'?'Approval requested':item.kind==='retry'?'Retry a reply?':'Discard this attempt?')}</h3>
      {replaced&&<p role="status">{uiText("The request changed. Review the new request before responding.")}</p>}
      {shape&&<ApprovalFacts card={shape.card}/>}
      {item.description&&(shape?.schedule?<JobText key={fingerprint} text={item.description}/>:<p>{item.description}</p>)}
      {/* A schedule request’s command is only a placeholder. Its description is the job. */}
      {item.command&&!shape?.schedule&&<pre>{item.command}</pre>}
      {shape&&<ApprovalWhy card={shape.card}/>}
      {item.kind==='approval'&&!item.command.trim()&&!item.description.trim()&&<p>{uiText("There’s no preview to review. You can only deny this request.")}</p>}
      {item.elsewhere&&<p>{item.elsewhere==='jobs'?uiText("Choose which jobs to allow in the Bot’s chat."):uiText("HQ can’t show all of this request. Review it in the Bot’s chat.")}</p>}
      {item.kind==='retry'&&<p>{uiText("The last attempt may have run. Trying again could repeat its work.")}</p>}
      {item.kind==='discard'&&<p>{uiText("Discarding ends this attempt. It can’t undo work that has already run.")}</p>}
      {!choices.length&&<p>{expiry!=null&&expiry<=Date.now()?uiText("This request expired."):'No supported response is available. Refresh the group.'}</p>}
      <div className="prompt-options">
        {!locked&&choices.map(choice=><button key={confirmChoice(choice)} className={choice==='once'?'primary':'secondary'} disabled={sending}
          onClick={()=>{
            if(check&&confirm!==confirmChoice(choice)){review(confirmChoice(choice));return}
            void run({id,action:'respond',review:item,choice,revision:bot.roomRevision})
          }}>{check&&confirm===confirmChoice(choice)?'Confirm '+responses[choice].toLowerCase():uiText(responses[choice])}</button>)}
        {choices.some(choice=>confirm===confirmChoice(choice))&&<button className="link" disabled={sending} onClick={()=>review('')}>{uiText("Cancel")}</button>}
        {item.elsewhere&&owner&&item.session&&<button className="secondary" disabled={sending} onClick={()=>void selectBot(owner,item.session)}>{uiText("Open chat")}</button>}
        {items.length>1&&<button className="link" disabled={sending} onClick={()=>{choose((index+1)%items.length);acceptPreview(fingerprintFor(items[(index+1)%items.length]));review('')}}>{uiText("Next request ·")} {items.length}</button>}
      </div>
    </>:pause?<div className="prompt-options">This discussion reached its round limit.
      {!locked&&<button className="secondary" disabled={sending} onClick={()=>void run({id,action:'continue',discussion:pause})}>{uiText("Continue discussion")}</button>}
    </div>:t.groupActions?.length?<p>{uiText("Open Group info to check the pending request.")}</p>:null}
    {error&&<p className="error" role="alert">{errorWords(error)}</p>}
    {(error||!choices.length&&!pause)&&<button className="link" disabled={sending} onClick={()=>{fail('');void loadChat(chatKey,true)}}>{uiText("Refresh group")}</button>}
  </div>
}
const seat=(m:RoomMember)=>m.member_id||m.profile||''
const label=(m:RoomMember)=>m.display_name||m.handle||m.profile||seat(m)
function rosterLabel(member:RoomMember,roster:RoomMember[]){
  const name=label(member)
  return roster.some(m=>m!==member&&label(m).toLowerCase()===name.toLowerCase())
    ? name+' (@'+(member.handle||member.profile||seat(member))+')' : name
}
const policyNames:Record<string,string>={manual:'Manual',smart:'Smart',off:'Off'}
function MemberPolicy({id,member,locked,name}:{id:string;member:RoomMember;locked:boolean;name:string}){
  const info={id,member:seat(member),profile:member.profile!,action:'policy'} as const
  const state=useResource(()=>window.hq.call('groupControl',info),[info.id,info.profile,info.member])
  const [mode,choose]=useState('')
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const expected=state.value?.mode
  const change=async()=>{
    if(!expected||!mode||mode===expected||busy||locked)return
    wait(true)
    fail('')
    try{
      await window.hq.call('groupControl',{...info,value:mode,expected})
      choose('')
      state.reload()
      toast('Approval mode updated for '+name)
    }catch(e){fail(errorText(e));choose('');state.reload()}
    finally{wait(false)}
  }
  return <div className="group-policy">
    <Feedback {...state}/>
    {expected&&<><div className="group-tools"><span>{uiText("Approvals")}</span>
      {locked||busy?<span>{policyNames[expected]}</span>:<Select label={'Approvals for '+name} value={mode||expected}
        options={approvalModes.map(m=>[m,policyNames[m]])} change={choose}/>}</div>
      {mode&&mode!==expected&&<><p className="hint">This changes approvals in every chat with {name}. {mode==='off'?'Off skips approval prompts.':mode==='smart'?'Smart uses the configured reviewer.':'Manual asks you to approve actions.'}</p>
      <div className="group-tools"><button className="secondary" disabled={busy} onClick={()=>choose('')}>{uiText("Cancel")}</button>
        <button className="primary" disabled={locked||busy} onClick={()=>void change()}>{uiText("Apply to")} {name}</button></div></>}
    </>}
    {error&&<p className="error" role="alert">{errorWords(error)}</p>}
  </div>
}
function Member({member,roster,id,locked,app}:{member:RoomMember;roster:RoomMember[];id:string;locked:boolean;app?:boolean}){
  const [open,show]=useState(false)
  const local=localMemberProfile(member)
  const profile=useHQ(s=>local?s.bots.find(b=>b.id===local&&!b.members):undefined)
  const name=profile&&(member.handle&&member.handle!==profile.id||rosterLabel(member,roster)!==label(member))
    ? profile.name+' (@'+profile.id+')' : label(member)
  const text=<>{label(member)} {member.handle&&<span className="hint">@{member.handle}</span>}</>
  return local?<details onToggle={e=>show(e.currentTarget.open)}>
      <summary>{text}</summary>
      {open&&!profile&&<p className="hint">{uiText("This Bot is no longer available on this gateway.")}</p>}
      {open&&profile&&<><p className="hint">{profile.description}</p><div className="group-tools"><span className="hint">{[profile.provider,profile.model].filter(Boolean).join(' · ')}</span>
          <button className="link" onClick={()=>void selectBot(profile.id)}>{uiText("Chat with")} {name}</button></div></>}
      {open&&profile&&!app&&<MemberPolicy member={member} id={id} locked={locked} name={name}/>}
    </details>:<div>{text} · Remote</div>
}
export function RoomIdentity({bot,editable,afterRename}:{bot:Bot;editable:boolean;afterRename:()=>void}){
 const [name,type]=useState(bot.name)
 const [photo,setPhoto]=useState<string|null>()
 const [error,fail]=useState('')
 const [busy,wait]=useState(false)
 const file=useRef<HTMLInputElement>(null)
 const image=photo===undefined?bot.image:photo||undefined
 async function choose(value?:File){
   if(!value)return
   wait(true)
   fail('')
   try{setPhoto(await groupPhoto(value,groupPhotoLimit))}
   catch(e){fail(uiText(errorText(e)))}
   finally{wait(false);if(file.current)file.current.value=''}
 }
 const renamed=name.trim()!==bot.name
 async function apply(){
   if(busy||!name.trim()||renamed&&!editable)return
   wait(true)
   fail('')
   try{
     if(renamed)await editBot(bot.id,{name:name.trim()})
     let here=false
     if(photo!==undefined){here=await setGroupPhoto(bot.id,photo);setPhoto(undefined)}
     if(renamed||photo!==undefined&&bot.appRoom)afterRename()
     toast(here?computerText("The shared group history is full, so only this Mac shows the photo."):uiText("Group details saved"))
   }catch(e){fail(errorText(e))}
   finally{wait(false)}
 }
 return <details className="group-identity">
   <summary>{uiText("Name and photo")}</summary>
   <div className="group-tools">
     <GroupFace bot={{...bot,image}} size={48}/>
     <input hidden type="file" ref={file} accept="image/png,image/jpeg,image/webp" aria-label={uiText("Group photo")} onChange={e=>void choose(e.target.files?.[0])}/>
     <button disabled={busy} className="secondary" onClick={()=>file.current?.click()}>{uiText("Choose photo")}</button>
     {image&&<button disabled={busy} className="link" onClick={()=>setPhoto(null)}>{uiText("Remove photo")}</button>}
   </div>
   <p className="hint">{bot.appRoom?uiText("The group photo shows on your other devices too."):uiText("The group photo stays on this device.")}</p>
   <label className="field-label" htmlFor="group-name">{uiText("Group name")}</label>
   <input id="group-name" className="field" maxLength={80} disabled={busy||!editable} value={name} onChange={e=>type(e.target.value)}/>
   <div className="group-tools"><button disabled={busy||!name.trim()||!renamed&&photo===undefined||renamed&&!editable} className="secondary" onClick={()=>void apply()}>{uiText("Save name and photo")}</button></div>
   {error&&<p role="alert" className="error">{errorWords(error)}</p>}
 </details>
}
function GroupActivity({state}:{state:GroupsStateResult}){
 const {room,driver_status:driver}=state
 const name=(member:unknown)=>{
   const person=room.members.find(m=>seat(m)===member)
   return person?rosterLabel(person,room.members):'Bot'
 }
  const entries=useResource(async()=>{
   if(state.app)return [...state.app.activity].reverse().map((e,i)=>({id:i.toString(),text:(e.who?name(e.who)+' · ':'')+e.text,at:e.at}))
   const {events}=await window.hq.rpc('default','groups.log',{room_id:room.room_id,since_seq:Math.max(0,(room.latest_seq??0)-180),limit:180})
   return [...events].reverse().flatMap(e=>{
     const who=name(e.payload.member_id??e.actor?.id)
     const text=groupActivityText(e,who)
     return text?[{id:e.event_id,text,at:millis(e.created_at)}]:[]
   })
 },[room.room_id,room.latest_seq])
 return <>
   {driver?.member_activity?.map(m=><p className="group-tools" key={m.member_id}>{name(m.member_id)} · {m.tool||m.status}</p>)}
   <Feedback {...entries}/>
   {entries.value?.length===0&&!driver?.member_activity?.length&&<p className="hint">{uiText("No recent activity.")}</p>}
   {entries.value?.map(e=><p className="group-tools" key={e.id}>{e.text}{!!e.at&&<time className="hint" dateTime={new Date(e.at).toISOString()}>{new Date(e.at).toLocaleString()}</time>}</p>)}
   <button className="link" onClick={entries.reload}>{uiText("Refresh activity")}</button>
 </>
}
const routes={everyone:'Everyone',auto:'Automatic',lead:'Lead Bot'}
function GroupForm({state,methods,bot,reload}:{state:GroupsStateResult;methods:string[];bot:Bot;reload:()=>void}){
  const {room,driver_status:driver}=state
  const id=room.room_id
  const pin=pinAction(bot)
  const [before,acknowledge]=useState(()=>roomContext(state.context))
  const [context,change]=useState(before)
  const [confirm,type]=useState('')
  const [error,fail]=useState('')
  const [saving,wait]=useState(false)
  const offline=useHQ(s=>s.status!=='online'||s.host?.readOnly)
  const thread=useHQ(s=>s.threads[keyFor(bot.id)])
  const [activity,showActivity]=useState(false)
  const muted=useHQ(s=>isMuted(s.prefs,bot.id))
  const bots=useHQ(s=>s.bots)
  const mayEdit=!offline&&methods.includes('groups.context')
  const busy=(t=thread)=> {
    return !!(t?.submitting||t?.running||t?.groupActions?.length||t?.prompts.length||hasSessionDraft(keyFor(bot.id),t)||driver?.working||driver?.pending_actions?.length||driver?.blocked)
  }
  const purpose=purposeOf(context.purpose)
  const count=byteCount(context.notes)
  const changed=JSON.stringify({...context,purpose})!==JSON.stringify(before)
  const modes=(driver?.routing_modes??[]).filter((m):m is keyof typeof routes=>Object.hasOwn(routes,m))
  const missingLead=context.routing==='lead'&&!availableLead(room.members,context.lead_member_id,
    bots.filter(b=>!b.members).map(b=>b.id))
  const valid=Array.from(purpose).length<=500&&count<=4096&&
    (modes.length?modes.includes(context.routing!):context.routing==='everyone')&&
    !missingLead
  // Repeated spaces look like one in the label, so they count as one here.
  const spaced=(name:string)=>name.replace(/\s+/g,' ').trim()
  const named=!!confirm&&spaced(confirm)===spaced(room.name)
  const submit=async(disband=false)=>{
    if(saving||offline||id!==bot.id.slice(5))return
    if(disband?(!named||busy(get().threads[keyFor(bot.id)])||changed):(!valid||!changed||!mayEdit))return
    wait(true);fail('')
    try{
      const result=await window.hq.call('groupControl',disband?{action:'disband',id,revision:room.revision,name:room.name,last:room.latest_seq??0}:
        {action:'context',id,revision:room.revision,context:{...context,purpose},before})
      if(disband&&result.closed){
        if(get().modal==='roomInfo'&&get().target===bot.id)modal()
        if(get().active===bot.id)await selectBot('default')
        forgetRoom(bot.id)
        await syncGroups()
        toast('Group disbanded')
      }else if(result.context){
        change(result.context);acknowledge(result.context);toast('Group info saved')
      }
    }catch(e){fail(errorText(e))}
    finally{wait(false)}
  }
  return <>
    <div className="group-tools">
      <h3>{room.name}</h3>
      {get().active!==bot.id&&<button className="link" onClick={()=>void selectBot(bot.id)}>{uiText("Open chat")}</button>}
    </div>
    <RoomIdentity bot={bot} editable={!offline&&!changed&&methods.includes('groups.rename')} afterRename={reload}/>
    {state.app?<><p className="hint">{uiText("HQ Bot runs this group while the app is open. Each member replies from a separate group session.")}</p>
      {state.app.omitted>0&&<p className="hint">The shared copy omits {state.app.omitted} older messages.</p>}
      <div className="group-tools"><span>{uiText("Pause Bots on request")}</span>
        <Toggle label={uiText("Pause Bots on request")} disabled={!!offline||saving||!!driver?.working} on={state.app.holdDetection} change={async enabled=>{
          wait(true)
          try{await window.hq.call('appGroup',{action:'holds',id,revision:room.revision,enabled});await syncGroups();reload()}
          catch(e){fail(errorText(e))}finally{wait(false)}
        }}/>
      </div><p className="hint">Say “@all pause” or mention a Bot with “stop”. Mention them again to resume.</p></>:<fieldset disabled={!mayEdit||saving} className="group-context">
      <label className="field-label" htmlFor="room-purpose">{uiText("Purpose")}</label>
      <input className="field" id="room-purpose" value={context.purpose} onChange={e=>change({...context,purpose:e.target.value})}/>
      {Array.from(purpose).length>500&&<p className="error">{uiText("Use up to 500 characters.")}</p>}
      <label className="field-label" htmlFor="room-notes">{uiText("Shared notes")}</label>
      <textarea className="field" id="room-notes" rows={3} value={context.notes} onChange={e=>change({...context,notes:e.target.value})}/>
      <p className={count>4096?'error':'hint'}>{count.toLocaleString()} of 4,096 bytes · Visible to all group members</p>
      {modes.length>0&&<div className="group-tools"><span>{uiText("Who replies")}</span>
        <Select label={uiText("Who replies")} options={modes.map(m=>[m,routes[m]])} value={context.routing!}
          change={value=>change(roomContext({...context,routing:value as keyof typeof routes,lead_member_id:room.members.length?seat(room.members[0]):undefined}))}/></div>}
      {context.routing==='lead'&&<div className="group-tools"><span>{uiText("Lead Bot")}</span>
        <Select label={uiText("Lead Bot")} options={room.members.map(m=>[seat(m),rosterLabel(m,room.members)])} value={context.lead_member_id||''}
          change={lead_member_id=>change({...context,lead_member_id})}/></div>}
      {missingLead&&<p role="alert" className="error">{uiText("Choose an available Lead Bot.")}</p>}
      {mayEdit&&<div className="group-tools"><button className="primary" disabled={!changed||!valid} onClick={()=>void submit()}>{uiText("Save group info")}</button></div>}
    </fieldset>}
    <div className="group-tools"><h3>{uiText("Members")}</h3>
    {bot.localRoom&&!offline&&methods.includes('groups.members.update')&&<button className="link" disabled={saving||changed} onClick={()=>modal('members',bot.id)}>{uiText("Edit members")}</button>}</div>
    {room.members.map(m=><Member key={seat(m)} member={m} roster={room.members} id={id} locked={!!offline||saving} app={!!state.app}/>)}
    <details onToggle={e=>showActivity(e.currentTarget.open)}><summary>{uiText("Activity")}</summary>{activity&&<GroupActivity state={state}/>}</details>
    <div className="group-tools"><button className="link" onClick={()=>muteBot(bot.id)}>{muted?'Unmute group':'Mute group'}</button>
    <button className="link" disabled={saving} onClick={pin.action}>{pin.label}</button></div>
    {driver?.last_error&&<p className="error">{driver.last_error}</p>}
    {driver?.pending_actions?.length?<p className="hint">{uiText("Review pending requests in this group’s chat.")}</p>:null}
    {!offline&&methods.includes('groups.disband')&&<details className="group-close">
      <summary className="danger">{uiText("Disband group…")}</summary>
      <p className="hint">{uiText("Close this group for everyone. Members keep their own chats. This can’t be undone.")}</p>
      {busy()?<p role="status">{uiText("Finish pending replies and clear the group draft first.")}</p>:changed?<p>{uiText("Save group changes or reopen Group info first.")}</p>:<>
        <label htmlFor="close-group" className="field-label">{uiText("Type")} {room.name} to confirm</label>
        <input className="field" id="close-group" autoComplete="off" value={confirm} disabled={saving} onChange={e=>type(e.target.value)}/>
        <div className="group-tools"><button className="secondary danger" disabled={saving||!named}
          onClick={()=>void submit(true)}>{uiText("Disband group")}</button></div>
      </>}
    </details>}
    {error&&<div role="alert"><p className="error">{errorWords(error)}</p><button className="link" onClick={reload}>{uiText("Reload group info")}</button></div>}
    {saving&&<Spinner/>}
  </>
}
export function RoomInfo({bot}:{bot:Bot}){
  const target=useHQ(s=>s.target)
  return <Dialog header label={uiText("Group info")} className="room-info">
    {!bot.members||target&&bot.id!==target
      ? <div className="dialog-body" role="alert">{uiText("This group is no longer available.")}</div>
      : <RoomData key={bot.id} bot={bot}/>}
  </Dialog>
}
function RoomData({bot}:{bot:Bot}){
  const [revision,bump]=useState(0)
  return <RoomRead key={revision} bot={bot} reload={()=>bump(n=>n+1)}/>
}
function RoomRead({bot,reload}:{bot:Bot;reload:()=>void}){
  const room_id=bot.id.slice(5)
  const data=useResource(async()=>{
    const [state,cap]=await Promise.all([window.hq.rpc('default','groups.state',{room_id}),window.hq.rpc('default','groups.capabilities',{})])
    if(!bot.members||state.room?.room_id!==room_id||state.room.disbanded_at)throw Error('This group is no longer available.')
    return {state,methods:bot.appRoom?appMethods:cap.methods??[]}
  },[room_id])
  return <div className="dialog-body">
      <Feedback {...data}/>
      {data.value&&<GroupForm bot={bot} {...data.value} reload={reload}/>}
    </div>
}
