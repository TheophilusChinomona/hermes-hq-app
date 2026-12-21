import {parseMemo} from '../src/shared/voiceMemo'
import {randomUUID} from 'node:crypto'
import type {CanonicalSnapshot,CanonicalSubmitResult,GroupsSendResult,CanonicalSessionListRow} from '../vendor/hermes/gateway-contract.generated'
import {string,storedId} from '../src/shared/identity'
import type {Ops,Outgoing,Question} from '../src/shared/types'
import {outcome,promptReview} from '../src/shared/questions'
import {toMessages} from '../src/shared/messages'
import type {Hermes} from './gateway'
import {createOwnedChat} from './ownedChat'
import {canDrive,digest,entryId,handle,identity,oldKey,roomChanged,roomEvent,seatId,truncate,type AppRoom,type Entry,type Seat} from './groupMirror'
import {formatPrompt,holdChanges,isPass,responders,threadOf} from './groupPrompt'
import {GroupRepository,sessionKey,type RoomTurn,type Round} from './groupRepository'

type LiveQuestion={display:Question;source:Question;turn:string}
const wait=(delay:number)=>new Promise<void>(resolve=>setTimeout(resolve,delay))
const active=(r:AppRoom,thread:string)=>r.log.filter(e=>threadOf(e)===thread)
const tick=(r:AppRoom)=>Math.max(Date.now(),(r.log.at(-1)?.at??0)+1)
const order=(room:AppRoom,thread:string,round:number)=>responders(room,thread,round).filter(canDrive).map(seatId)
const interrupted='The group turn couldn’t be verified. Check its activity before sending again.'
const snapshotRows=(s:CanonicalSnapshot)=>Array.isArray(s.messages)?s.messages:[]
function matchesTurn(t:RoomTurn,snapshot:CanonicalSnapshot){
 // A receipt can arrive late. A different prompt supersedes even a
 // matching generation, and a missing receipt needs the exact prompt.
 if(t.generation!=null&&snapshot.execution_generation!==t.generation)return false
 const prompts=snapshotRows(snapshot).slice(t.before).filter(row=>row.role==='user')
 if(!prompts.length)return t.generation!=null
 return prompts.length===1&&digest(string(prompts[0].text||prompts[0].content))===t.signature
}
const sessionTitle=(room:AppRoom,thread:string)=>'Group: '+(room.roomId||room.name)+' · '+thread
function legacyTitle(title:string,room:AppRoom,thread:string){
 // The first rename converts a legacy room name to its stable digest.
 // The already bound member session still carries the original title.
 const prefix='Group: ',suffix=' · '+thread
 return title.startsWith(prefix)&&title.endsWith(suffix)&&
   oldKey(title.slice(prefix.length,-suffix.length))===room.roomId
}
function questionsFor(member:string,t:RoomTurn,questions:Question[]){
 return questions.map(source=>{
   const title=member+' · '+source.title
   const choices=source.type==='approval'?(source.choices??['deny','once']).filter(c=>c==='deny'||(c==='once'&&(source.detail||source.title!=='Allow this action?'))):source.choices
   return {source,display:{...source,title,choices,id:digest([t.id,source.id])},turn:t.id}
 })
}

export class AppGroupDriver {
 private drives=new Map<string,number>()
 private generation=0
 private questions=new Map<string,LiveQuestion[]>()
 private submissions=new Map<string,{stopped:boolean}>()
 private stops=new Map<string,Promise<{cancelled:number;hold_stored?:false}>>()
 constructor(private store:GroupRepository,private hermes:Hermes,private refresh:()=>void){}
 get busy(){return !!(this.drives.size||this.submissions.size||this.stops.size)}
 close(){
   this.generation++
   this.drives.clear()
   this.questions.clear()
   this.submissions.clear()
   this.stops.clear()
 }
 current(id:string){return this.questions.get(id)?.map(q=>q.display)??[]}
 async answer(input:Ops['answer'][0]){
   const id=input.sid
   if(input.profile!=='room:'+id)throw Error(roomChanged)
   const room=await this.store.fresh(id)
   const state=this.store.saved(id)
   const t=state.waiting
   const q=this.questions.get(id)?.find(p=>p.display.id===input.id)
   if(!q||!t||t.id!==q.turn||t.members!==identity(room)||t.stopped||!this.store.available(t.author)||t.owner!==this.store.account(t.author)||
     promptReview(q.display)!==input.review||q.display.type==='approval'&&!q.display.choices?.includes(input.value))throw Error(roomChanged)
   const response=await this.hermes.answer({...input,id:q.source.id,profile:t.author,sid:t.session,review:promptReview(q.source)})
   if(!response.remaining?.length)this.questions.delete(id)
   // Keep a group dismissal in this device's encrypted journal. Never add a
   // member's private request or a synthetic reply to the shared group log.
   const receipt = input.dismiss ? outcome({ ...q.display, locked: response.question.locked }, input) : undefined
   if (receipt) {
     state.dismissals = [...(state.dismissals ?? []), { anchor: t.last, receipt }].slice(-50)
     try { this.store.save(id) } catch { /* The request has already been settled. */ }
   }
   this.refresh()
   return {remaining:response.remaining,receipt}
 }
 async send(input:Outgoing, stageMemo?:()=>Promise<string>, upload?:import('./uploads').Upload):Promise<GroupsSendResult>{
   const {sid:id,profile}=input
   let text=string(input.text).trim()
   const memo=input.files.length===1&&input.files[0].memo&&stageMemo
   if(!id||profile!=='room:'+id||!string(input.id)||input.id.length>160||(!memo&&(!text||input.files.length)))
     throw Error('Write a message or record a voice memo for this group.')
   if(/^\/[a-z][\w-]*(\s|$)/i.test(text))throw Error('Slash commands are only available in a Bot’s own chat.')
   if(text.length>8000)throw Error('Use up to 8,000 characters in a group message.')
   if(this.stops.has(id))throw Error('Wait for this group to stop before sending another message.')
   if(this.submissions.has(id))throw Error('Wait for this group message to finish sending.')
   const submission={stopped:false}
   this.submissions.set(id,submission)
   try{
     const original=this.store.room(id)
     const signature=identity(original)
     let latest=await this.store.fresh(id)
     if(this.submissions.get(id)!==submission||identity(latest)!==signature)throw Error(roomChanged)
     if(submission.stopped)throw Error('The group message was stopped before sending.')
     const prev=latest.log.find(e=>e.id===input.id)
     if(prev){
       if(prev.from.kind!=='user'||(memo?parseMemo(prev.text)?.rest:prev.text)!==text)throw Error(roomChanged)
       return {accepted:true,event:roomEvent(latest,prev,latest.log.indexOf(prev)),client_event_id:prev.id}
     }
     if(input.roomThread&&!latest.log.some(e=>threadOf(e)===input.roomThread))throw Error('Reopen the original group thread before replying.')
     if(memo){
       text=[await memo(),text].filter(Boolean).join('\n\n')
       latest=await this.store.fresh(id)
       if(this.submissions.get(id)!==submission||submission.stopped||identity(latest)!==signature||
         input.roomThread&&!latest.log.some(e=>threadOf(e)===input.roomThread))throw Error(roomChanged)
       if(text.length>8000)throw Error('Use up to 8,000 characters in a group message.')
     }
     upload?.commit()
     const thread=input.roomThread||'t'+digest(input.id).slice(0,18)
     const entry:Entry={id:input.id,from:{name:'You',kind:'user'},text,thread,at:tick(latest)}
     const next={...latest,log:[...latest.log,entry]}
     const selected=order(next,thread,0)
     if(!selected.some(name=>this.store.available(name)))throw Error('No addressed member of this group is available on the current gateway.')
     const state=this.store.saved(id)
     if(state.error&&state.waiting)throw Error('Check the previous reply before sending another group message.')
     if(state.pending.length>=20)throw Error('Finish the current discussion before sending more messages.')
     this.store.save(id)
     const room=await this.store.append(id,signature,entry)
     if(this.submissions.get(id)!==submission)throw Error(roomChanged)
     // A completed write stays in history even if Stop won the race.
     if(!submission.stopped){
       state.holds=holdChanges(state.holds,room,text)
       this.queue(room,thread,input.id)
     }
     return {accepted:true,event:roomEvent(room,entry,room.log.findIndex(e=>e.id===entry.id)),driver_started:!submission.stopped,client_event_id:entry.id}
   }finally{if(this.submissions.get(id)===submission)this.submissions.delete(id)}
 }
 private queue(room:AppRoom,thread:string,entry:string){
   const state=this.store.saved(room.id)
   state.pending.push({thread,entry,members:identity(room),round:0,queue:order(room,thread,0),spoke:0,posted:0,failed:[],took:0})
   state.error=undefined
   state.retry=undefined
   this.store.activity(room.id,'Message queued')
   this.store.save(room.id)
   this.wake(room.id)
   this.refresh()
 }
 // Reconnect to a journalled turn. Only collect its existing admission.
 reconcile(id:string,turn:string){
   const data=this.store.saved(id)
   if(!turn||!data.error||data.waiting?.id!==turn||this.drives.has(id))throw Error(roomChanged)
   data.error=undefined
   this.store.save(id)
   this.wake(id)
   this.refresh()
 }
 retry(id:string,entry:string){
   const room=this.store.room(id)
   const state=this.store.saved(id)
   const source=room.log.find(e=>entryId(e)===entry&&e.from.kind==='user')
   if(!entry||state.retry!==entry||!source||state.pending.length||state.waiting)throw Error(roomChanged)
   this.queue(room,threadOf(source),entry)
 }
 wake(id:string){
   if(this.drives.has(id)||this.stops.has(id))return
   const data=this.store.saved(id)
   if(!data.waiting&&!data.pending.length)return
   const token=++this.generation
   this.drives.set(id,token)
   const valid=()=>this.drives.get(id)===token&&!this.stops.has(id)
   void this.work(id,valid).catch(()=>{
     if(!valid())return
     data.error=interrupted
     if(!data.waiting){
       const round=data.pending[0]
       if(!round?.took&&data.pending.length===1)data.retry=round.entry
       data.pending=[]
     }
     try{this.store.save(id)}catch{}
   }).finally(()=>{
     if(!valid())return
     this.drives.delete(id)
     this.questions.delete(id)
     this.refresh()
   })
 }
 stop(id:string){
   const pending=this.stops.get(id)
   if(pending)return pending
   const submission=this.submissions.get(id)
   if(submission)submission.stopped=true
   const current=():boolean=>this.stops.get(id)===request
   const request=Promise.resolve().then(()=>current()?this.stopRound(id,current):{cancelled:0}).finally(()=>{
     if(this.stops.get(id)===request)this.stops.delete(id)
   })
   this.stops.set(id,request)
   return request
 }
 private async stopRound(id:string,current:()=>boolean){
   this.store.guard()
   const state=this.store.saved(id)
   this.drives.delete(id);this.questions.delete(id)
   state.pending=[]
   const t=state.waiting
   if(t)t.stopped=true
   state.retry=undefined
   state.error=undefined
   this.store.activity(id,'Stop requested')
   this.store.save(id)
   if(!t){this.refresh();return {cancelled:0}}
   try{
     if(!this.store.available(t.author)||this.store.account(t.author)!==t.owner)return {cancelled:0}
     const info=await this.hermes.groupSnapshot(t.author,t.session)
     if(!current())return {cancelled:0}
     this.store.guard()
     if(state.waiting!==t||this.store.saved(id)!==state||this.store.account(t.author)!==t.owner)throw Error(roomChanged)
     if(!info.running||!matchesTurn(t,info)||!Number.isSafeInteger(info.execution_generation))return {cancelled:0}
     const stopped=await this.hermes.client(t.author).request<{hold_stored?:boolean}>('session.interrupt',{
       session_id:t.session,execution_generation:info.execution_generation,hold_queue:true,
     })
     if(stopped?.hold_stored===false&&current()&&state.waiting===t&&this.store.saved(id)===state&&
        this.store.available(t.author)&&this.store.account(t.author)===t.owner)
       return {cancelled:1,hold_stored:false as const}
     return {cancelled:1}
   }finally{
     if(current()&&state.waiting===t&&this.store.saved(id)===state){
       state.waiting=undefined
       this.store.save(id)
     }
     if(current())this.refresh()
   }
 }
 private async session(room:AppRoom,thread:string,member:Seat,check:()=>void){
   const profile=member.name
   const owner=this.store.account(profile)
   const key=sessionKey(thread,profile)
   const state=this.store.saved(room.id)
   const old=state.sessions[key]
   if(old?.owner&&owner!==old.owner)throw Error('The member’s profile changed.')
   if(old)return {...old,fresh:false}
   const title=sessionTitle(room,thread)
   if(title.length>296||/[\r\n\0]/.test(title))throw Error('This thread needs a new group message.')
   const client=this.hermes.client(profile)
   const list=await client.request<{sessions:CanonicalSessionListRow[];next_cursor?:string|null}>('session.list',{title,include_hidden:true,limit:20})
   check()
   const matches=list.sessions.filter(s=>s.title===title||s.root_title===title)
   if(list.next_cursor||matches.length>1)throw Error('Several member sessions match this group thread.')
   let sid=matches.length?storedId(matches[0]):undefined
   if(matches.length&&!sid)throw Error(roomChanged)
   if(sid){
     // The title lookup includes visible chats. A title alone never grants
     // access to a conversation. Require the native group prompt history.
     const existing=await this.hermes.groupSnapshot(profile,sid)
     check()
     const prefix=formatPrompt(room,member,thread,[],false).split(', one participant in a group chat')[0]+', one participant in a group chat'
     const prompts=snapshotRows(existing).filter(r=>r.role==='user')
     if(!prompts.length||prompts.some(r=>!string(r.text||r.content).startsWith(prefix)))throw Error(roomChanged)
   }
   if(!sid){
     const request_id=digest([owner,room.id,key]).slice(0,32)
     const created=await createOwnedChat(client,profile,{title,hidden:true,follow_profile_config:true,request_id},check)
     check()
     if(created.info?.profile_name&&created.info.profile_name!==profile)throw Error(roomChanged)
     sid=created.stored_session_id||created.session_id
   }
   if(!sid||owner!==this.store.account(profile))throw Error(roomChanged)
   state.sessions[key]={owner,sid}
   this.store.save(room.id)
   return {owner,sid,fresh:!matches.length,anchor:undefined}
 }
 private async work(id:string,alive:()=>boolean){
   const state=this.store.saved(id)
   const check=()=>{if(!alive())throw Error(interrupted);this.store.guard()}
   // A journalled request is inspected before anything else, including on
   // restart. Never resubmit an attempt when its transport outcome is unknown.
   while(state.waiting||state.pending.length){
     check()
     if(state.waiting){
       await this.collect(id,state.waiting,check)
       this.questions.delete(id)
       this.refresh()
       continue
     }
     const room=await this.store.fresh(id)
     check()
     const round=state.pending[0]
     if(!round)break
     if(identity(room)!==round.members||!room.log.some(e=>entryId(e)===round.entry)){
       state.pending.shift()
       state.error=roomChanged
       this.store.save(id)
       continue
     }
     if(!round.queue.length||round.posted>=10){
       if(round.spoke&&round.round<2&&round.posted<10){
         round.queue=order(room,round.thread,++round.round)
         round.spoke=0
         this.store.save(id)
         continue
       }
       this.store.activity(id,(round.round>=2&&round.spoke||round.posted>=10)?'Round limit reached':'Discussion finished')
       if(round.failed.length&&!round.took)state.retry=round.entry
       state.pending.shift()
       this.store.save(id)
       continue
     }
     const name=round.queue[0]
     const member=room.members.find(s=>seatId(s)===name&&canDrive(s))
     const done=()=>{round.queue.shift();this.store.save(id)}
     if(!member||round.failed.includes(name)||state.holds.includes(name)){done();continue}
     try{
       if(!this.store.available(name))throw Error('Member unavailable.')
       await this.turn(room,round,member,check)
       if(!state.waiting)done()
     }catch(e){
       check()
       if(state.waiting)throw e
       round.failed.push(name)
       const reason=/support these session options|hidden.*session|session.*hidden/i.test(String(e))?
         'This gateway cannot create a private group session. Update Hermes before trying again.':
         'Couldn’t reach @'+handle(member)+'. Check this member’s connection.'
       this.store.activity(id,'Couldn’t start the turn',name)
       state.error=reason
       done()
     }
   }
 }
 private async turn(room:AppRoom,round:Round,member:Seat,check:()=>void){
   const {id}=room,{thread}=round
   const state=this.store.saved(id)
   const previous=state.sessions[sessionKey(thread,member.name)]
   const log=active(room,thread)
   const delta=log.slice(previous?.anchor?log.findIndex(e=>entryId(e)===previous.anchor)+1:0)
   if(!delta.length)return
   const session=await this.session(room,thread,member,check)
   check()
   const {sid,owner}=session
   const info=await this.hermes.groupSnapshot(member.name,sid)
   check()
   if(info.running||info.pending?.length||info.questions.length)throw Error('Member is still working.')
   const title=info.info?.title
   if(title&&title!==sessionTitle(room,thread)&&
     !(previous?.owner===owner&&previous.sid===sid&&legacyTitle(title,room,thread)))throw Error(roomChanged)
   const prompt=formatPrompt(room,member,thread,delta,session.fresh)
   const current=await this.store.fresh(id)
   check()
   if(round.members!==identity(current)||!this.store.available(member.name)||this.store.account(member.name)!==owner)throw Error(roomChanged)
   const t:RoomTurn={id:randomUUID(),author:member.name,owner,session:sid,before:snapshotRows(info).length,
     thread,last:entryId(delta.at(-1)!),start:Date.now(),members:round.members,signature:digest(prompt)}
   state.waiting=t
   round.queue.shift()
   this.store.activity(id,'Working',member.name)
   this.store.save(id)
   this.refresh()
   const client=this.hermes.client(member.name)
   const receipt=await client.request<CanonicalSubmitResult>('prompt.submit',{session_id:sid,input_id:t.id,text:prompt})
   check()
   // A gateway's profile_id can be a filesystem identity. Check the
   // connected Bot and session, independent of the form of that ID.
   if(!('ref' in receipt)||receipt.ref.session_id!==sid||client!==this.hermes.client(member.name)||
      !this.store.available(member.name)||this.store.account(member.name)!==owner)throw Error(interrupted)
   t.admission=receipt.admission_id
   t.generation=receipt.execution_generation??undefined
   if(receipt.status!=='unknown')round.took++
   this.store.save(id)
 }
 private async collect(id:string,t:RoomTurn,check:()=>void){
   const state=this.store.saved(id)
   const round=state.pending[0]
   const key=sessionKey(t.thread,t.author)
   const session=state.sessions[key]
   const attached=()=>this.store.available(t.author)&&this.store.account(t.author)===t.owner
   const release=(error?:string)=>{
     state.waiting=undefined;state.pending=[];state.error=error
     this.store.save(id)
   }
   if(t.stopped)return release()
   if(!session||session.sid!==t.session||session.owner!==t.owner||!round||
      round.thread!==t.thread||round.members!==t.members)return release(interrupted)
   let polls=0
   for(;;){
     check()
     if(!attached())return release(interrupted)
     const snapshot=await this.hermes.groupSnapshot(t.author,t.session)
     check()
     if(!attached()||t.generation!=null&&snapshot.execution_generation!==t.generation||
        snapshot.questions.length&&!matchesTurn(t,snapshot))return release(interrupted)
     const current=questionsFor('@'+t.author,t,snapshot.questions)
     const previous=this.questions.get(id)??[]
     this.questions.set(id,current)
     if(JSON.stringify(previous)!==JSON.stringify(current))this.refresh()
     if(!snapshot.running&&!snapshot.pending?.length&&!current.length){
       const rows=snapshotRows(snapshot).slice(t.before)
       const ask=rows.findIndex(row=>row.role==='user'&&digest(string(row.text||row.content))===t.signature)
       const other=rows.slice(ask+1).some(row=>row.role==='user')
       if(ask<0||other){
         if(!other&&polls++<2){await wait(450);continue}
         // A turn in another chat or a rewritten transcript cannot be
         // attributed to the group. Never publish that chat's content.
         return release(interrupted)
       }
       const answer=toMessages(rows.slice(ask+1)).findLast(m=>m.role==='assistant'&&!m.commentary&&m.text.trim()&&!isPass(m.text))?.text.trim()
       const room=await this.store.fresh(id)
       check()
       if(identity(room)!==t.members||!attached())return release(roomChanged)
       session.anchor=t.last
       const log=active(room,t.thread)
       const last=log.at(-1)
       const duplicate=last&&last.from.kind==='member'&&last.from.name===t.author&&last.text===answer&&Date.now()-last.at<600000
       if(answer&&!duplicate){
         const entry:Entry={id:t.id,from:{kind:'member',name:t.author},text:truncate(answer,8000),at:tick(room),thread:t.thread}
         const saved=await this.store.append(id,t.members,entry)
         check()
         if(entryId(active(saved,t.thread).at(-1)!)===t.id)session.anchor=t.id
         round.posted++;round.spoke++
         this.store.activity(id,'Replied',t.author)
       }else this.store.activity(id,'Passed',t.author)
       state.waiting=undefined
       state.error=undefined
       this.store.save(id)
       return
     }
     if(Date.now()-t.start>15*60_000&&!current.length)throw Error(interrupted)
     await wait(++polls<6?500:2500)
   }
 }
}
