import { composerMessage } from './shared/backgroundText'
import {emptyThread} from './shared/messages'
import {keyFor} from './shared/identity'
import type {Message,ReplyLink,Thread} from './shared/types'
import {acceptsBusy,addThreadLink,anchoredAt,canQueueToThread,createdThread,isAnchor,replyRef,threadBody,threadLinks,threadNote,threadOrigin,threadsFor,type ThreadInfo} from './shared/threads'
import {get,loadChat,openReply,pref,send,set,setDraft,setSideUnread,toast,update} from './store'

export function saveLink(ref:string,link:ReplyLink){
 const origin=threadOrigin(ref)
 if(!origin)return
 const [profile,parentId,anchor]=origin
 const prefs=get().prefs
 const created=link.created??Date.now()
 const botThreads=addThreadLink(prefs.sessionPrefs.botThreads,
   {profile,parentId,anchorRow:Number(anchor.slice(4)),startedAt:created/1000,storedId:link.sid})
 pref({replyLinks:{...prefs.replyLinks,[ref]:{...link,created}},sessionPrefs:{...prefs.sessionPrefs,botThreads}})
}
export function setLink(ref:string,patch:Partial<ReplyLink>){
 const p=get().prefs
 const old=p.replyLinks[ref]
 if(!old||Object.entries(patch).every(([k,v])=>old[k as keyof ReplyLink]===v))return
 pref({replyLinks:{...p.replyLinks,[ref]:{...old,...patch}}})
}
const linkIndex = new WeakMap<Record<string, ReplyLink>, Map<string, [string, ReplyLink]>>()
function getLinkIndex(replyLinks: Record<string, ReplyLink>) {
 let index = linkIndex.get(replyLinks)
 if (index) return index
 index = new Map()
 for (const entry of Object.entries(replyLinks)) {
  const origin = threadOrigin(entry[0])
  if (origin && entry[1].sid) {
   const k = origin[0] + '\0' + entry[1].sid
   if (!index.has(k)) index.set(k, entry)
  }
 }
 linkIndex.set(replyLinks, index)
 return index
}
export function linkOf(t:Pick<Thread, 'profile' | 'sid' | 'requested'>){
 if(!t.sid||!t.requested)return
 return getLinkIndex(get().prefs.replyLinks).get(t.profile + '\0' + t.sid)
}
export function noteSeen(key:string){
 const t=get().threads[key]
 if(!t?.sid||t.error||t.loading||t.cachedAt)return
 if(t.requested)setSideUnread(t.profile,t.requested)
 if(t.unread)update(key,{unread:false})
 const link=linkOf(t)
 if(link){
   const seen=t.rows.at(-1)?.time
   if(link[1].unread||seen&&seen>(link[1].seen??0))setLink(link[0],{unread:false,seen:seen??Date.now()})
 }
}
export function returnNote(t:Thread){
 if(t.running||!t.sid||t.requested&&linkOf(t))return
 const ready=threadsFor(get().prefs,t).flatMap(item=>{
   const thread=get().threads[item.key]
   if(!item.link.pendingNote||!thread||thread.loading||thread.cachedAt||thread.running||thread.error||thread.prompts.length||thread.queued.length||thread.submitting)return []
   const rows=threadBody(thread.rows,item.link.cut)
   if(!rows.some(m=>m.role==='assistant'&&!m.pending&&!m.stopped&&!m.commentary&&m.text.trim()))return []
   return [{ref:item.ref,rows}]
 })
 const text=threadNote(ready.map(item=>item.rows))
 if(text)return {text,refs:ready.map(item=>item.ref)}
}
export function startThread(origin:Message,another=false){
 const s=get(),t=s.threads[s.key]
 if(!t?.sid||!isAnchor(origin))return
 const first=threadsFor(s.prefs,t).find(info=>info.row===origin.id)
 if(first&&!another)return openReply(origin,first)
 openReply(origin,undefined,another?crypto.randomUUID():undefined)
}
export function viewThread(info:ThreadInfo){
 const s=get(),t=s.threads[s.key]
 if(!t?.sid||info.link.sid===t.sid||info.key!==keyFor(t.profile,info.link.sid))return
 const [profile,parentId]=threadOrigin(info.ref)??[]
 if(t.profile!==profile||t.sid!==parentId)return
 const anchor=anchoredAt(t.rows,info.row)
 openReply(anchor??{id:info.row,text:'Earlier message',role:'user',time:0},info)
}
const mainCache = new Map<string, string | undefined>()
let mainCacheRefs: { replyLinks: Record<string, ReplyLink>; botThreads: unknown } | undefined
export function mainFor(t:Pick<Thread, 'profile' | 'sid' | 'requested'>){
 if(!t.sid)return
 const { replyLinks, sessionPrefs } = get().prefs
 const botThreads = sessionPrefs.botThreads
 if (!mainCacheRefs || mainCacheRefs.replyLinks !== replyLinks || mainCacheRefs.botThreads !== botThreads) {
  mainCacheRefs = { replyLinks, botThreads }
  mainCache.clear()
 }
 const cacheKey = t.profile + '\0' + t.sid + '\0' + (t.requested ?? '')
 if (mainCache.has(cacheKey)) return mainCache.get(cacheKey)
 const item = threadLinks(botThreads).find(v => v.storedId === t.sid && v.profile === t.profile)
 const link = item ? undefined : linkOf(t)
 const result = item?.parentId ?? (link ? threadOrigin(link[0])?.[1] : undefined)
 if (mainCache.size >= 128) mainCache.delete(mainCache.keys().next().value!)
 mainCache.set(cacheKey, result)
 return result
}
const working=new Set<string>()
export const latestAnchor=(t:Thread)=>t.rows.findLast(isAnchor)
export function available(t:Thread){
 return !!(t.sid&&!t.profile.startsWith('room:')&&!t.archived&&!t.readonly&&!t.loading&&!t.error&&!t.cachedAt&&!t.prompts.length&&!t.submitting&&
    t.running&&latestAnchor(t)&&!mainFor(t)&&get().status==='online'&&!get().host?.readOnly)
}
export function busyDestination(t:Thread){
 if(t.busyThread?.optedOut||get().prefs.appearance['hqn.sendWhileBusy']==='queue')return
 if(acceptsBusy(t)&&available(t)){
   const dest=t.busyThread!.key
   const child=get().threads[dest]
   if(child?.profile===t.profile&&!child.error&&!child.readonly)return dest
 }
}
export function waitInMain(key:string){
 update(key,{busyThread:{key:'',optedOut:true,at:Date.now()}})
}
const changed='The original chat changed. Check its draft and queue before continuing.'
export async function moveToThread(key:string,admission?:string){
 const parent=get().threads[key]
 if(working.has(key)||!parent||get().key!==key||!available(parent)||!parent.sid)throw Error(changed)
 const {profile,sid,generation}=parent
 const anchor=latestAnchor(parent)!
 const queued=admission?parent.queued.find(q=>q.admission_id===admission):undefined
 const source=queued&&parent.rows.find(m=>m.run===admission)
 if(admission&&(!queued||!canQueueToThread(queued.text)||!composerMessage(queued)||queued.steering))throw Error(changed)
 const files=queued?source?.files??[]:parent.files
 const text=queued?source?.text||queued.text:parent.draft
 const links=queued?undefined:parent.links
 const quoted=queued?undefined:parent.quoted
 if(!text.trim()&&!files.length&&!links?.length||!canQueueToThread(text||'Attachment')||files.some(f=>f.missing))throw Error('Check this message before starting a thread.')
 working.add(key)
 const current=()=>{
   const t=get().threads[key]
   if(!t||get().key!==key||!available(t)||t.generation!==generation||t.sid!==sid||
      (queued?!t.queued.some(q=>q.admission_id===admission&&composerMessage(q)&&q.text===queued.text):
       t.draft!==text||t.files!==files||t.links!==links||t.quoted!==quoted))throw Error(changed)
   return t
 }
 try{
   let dest=busyDestination(parent)
   if(!dest){
     const id=crypto.randomUUID()
     const base=replyRef(profile,sid,anchor.id)
     const ref=threadsFor(get().prefs,parent).some(r=>r.ref===base)?createdThread(profile,sid,anchor.id,id):base
     const result=await window.hq.call('branch',{profile,parent:sid,row:Number(anchor.id.slice(4)),id,
       title:anchor.text,independent:true,fromQueue:admission,expected:anchor.text})
     current()
     dest=keyFor(profile,result.sid)
     if(get().threads[dest])throw Error(changed)
     saveLink(ref,result)
     set(s=>({threads:{...s.threads,[dest!]:{...emptyThread(profile,result.sid),sid:result.sid,modelOverride:parent.modelOverride}}}))
     await loadChat(dest)
   }
   current()
   const child=get().threads[dest]
   if(!child?.sid||child.draft||child.quoted||child.files.length||child.links?.length||child.rows.some(r=>r.delivery==='failed'||r.delivery==='unknown')||
       child.profile!==profile||child.error||child.readonly||child.submitting||child.loading||child.prompts.length||child.cachedAt)
      throw Error('Review the open thread before moving another message there.')
   const pair=linkOf(child)
   if(!pair||threadOrigin(pair[0])?.[1]!==sid)throw Error(changed)
   if(queued){
     // Keep the parent copy until the owner proves the queued admission
     // has been withdrawn. Persist the review draft before that RPC.
     setDraft(text,dest)
     if(JSON.parse(localStorage.getItem('hq.draft:'+dest)??'null')!==text)throw Error('Free up local storage before moving this message.')
     try{
       await window.hq.call('withdrawQueued',{profile,sid,admission:queued.admission_id,text:queued.text,generation})
     }catch(e){
       setLink(pair[0],{unread:true})
       void loadChat(key,true)
       throw e
     }
     update(key,t=>({...t,queued:t.queued.filter(r=>r.admission_id!==admission),rows:t.rows.filter(r=>r.run!==admission)}))
     if(get().threads[dest]?.draft!==text||get().threads[dest]?.submitting)throw Error(changed)
   }else setDraft(text,dest)
   update(dest,{files,links,quoted})
   if(!queued){
     setDraft('',key)
     update(key,{files:[],links:undefined,quoted:undefined})
   }
   update(key,{busyThread:{key:dest,at:Date.now()}})
   setLink(pair[0],{pendingNote:true})
   await send(undefined,false,undefined,dest)
   const latest=get().threads[dest]
   if(!latest||latest.draft||latest.error||latest.rows.some(r=>r.delivery==='failed'||r.delivery==='unknown')){
     update(key,{busyThread:undefined})
     if(get().key===key)viewThread({key:dest,link:pair[1],row:anchor.id,ref:pair[0]})
     return
   }
   toast('Sent in a thread. The main reply is still running.')
 }finally{working.delete(key)}
}
