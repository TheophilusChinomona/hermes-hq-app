import {string,record,keyFor} from './identity'
import type {Message,ReplyLink,Thread} from './types'

export type ThreadLink={storedId:string;parentId:string;profile:string;startedAt:number;anchorRow?:number}
export type ThreadInfo={ref:string;link:ReplyLink;row:string;key:string}
export const replyRef=(profile:string,sid:string,mid:string)=>JSON.stringify([profile,sid,mid])
export const threadKey=(profile:string,sid:string,mid:string)=>keyFor(profile,'reply-'+sid+'-'+mid)
export const createdThread=(profile:string,sid:string,row:string,key?:string)=>{
 const ref=replyRef(profile,sid,row)
 return key&&key!==ref?JSON.stringify([profile,sid,row,key]):ref
}
const id=(v:unknown)=>typeof v==='string'&&!!v.trim()&&v.length<512&&!/[\n\r\0]/.test(v)
const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0
export function threadLinks(value:unknown):ThreadLink[]{
 const seen=new Set<string>()
 if(!Array.isArray(value))return []
 return value.flatMap(v=>{
   const m=record(v)
   if(!id(m.storedId)||!id(m.parentId)||!id(m.profile)||m.parentId===m.storedId||
      typeof m.startedAt!=='number'||!Number.isFinite(m.startedAt)||m.startedAt<=0||m.anchorRow!=null&&!safe(m.anchorRow))return []
   const pair=JSON.stringify([m.profile,m.storedId])
   if(seen.has(pair))return []
   seen.add(pair)
   return [{storedId:string(m.storedId),profile:string(m.profile),parentId:string(m.parentId),startedAt:m.startedAt,
    ...(safe(m.anchorRow)?{anchorRow:m.anchorRow}:{})}]
 }).sort((a,b)=>b.startedAt-a.startedAt).slice(0,200)
}
export function addThreadLink(value:unknown,item:ThreadLink){
 return threadLinks([item,...threadLinks(value)])
}
export function threadOrigin(ref:string):[string,string,string]|undefined{
 try{
   const a=JSON.parse(ref)
   if(Array.isArray(a)&&id(a[0])&&id(a[1])&&/^row:[1-9]\d*$/.test(a[2]))return [a[0],a[1],a[2]]
 }catch{}
}
type Links={replyLinks:Record<string,ReplyLink>;sessionPrefs:{botThreads?:unknown}}
export function threadsFor(owner:Links,t:Thread):ThreadInfo[]{
 const {profile,sid}=t
 if(!sid||profile.startsWith('room:'))return []
 const found=new Map<string,ThreadInfo>()
 const add=(ref:string,link:ReplyLink,row:string)=>{
  if(!id(link?.sid)||link.sid===sid||found.has(link.sid))return
  found.set(link.sid,{ref,link,row,key:keyFor(profile,link.sid)})
 }
 for(const [ref,link] of Object.entries(owner.replyLinks)){
   const origin=threadOrigin(ref)
   if(origin&&origin[0]===profile&&origin[1]===sid)add(ref,link,origin[2])
 }
 for(const item of threadLinks(owner.sessionPrefs.botThreads)){
   if(item.profile!==profile||item.parentId!==sid||found.has(item.storedId))continue
   const row=item.anchorRow?'row:'+item.anchorRow:t.rows.findLast(r=>r.role==='user'&&(r.time||0)<=item.startedAt*1000&&isAnchor(r))?.id
   if(!row)continue
   const base=replyRef(profile,sid,row)
   const ref=owner.replyLinks[base]||[...found.values()].some(v=>v.ref===base)?createdThread(profile,sid,row,item.storedId):base
   add(ref,{sid:item.storedId,created:item.startedAt*1000},row)
 }
 return [...found.values()].sort((a,b)=>(a.link.created??0)-(b.link.created??0))
}
export const isAnchor=(r:Message)=>/^row:[1-9]\d*$/.test(r.id)&&!r.pending&&!r.delivery&&!r.protectedTurn&&!r.decision&&
 (r.role==='user'||r.role==='assistant'&&!r.commentary)
export function anchoredAt(rows:Message[],row:string){
 const exact=rows.findLast(r=>r.id===row&&isAnchor(r))
 if(exact)return exact
 const n=Number(row.slice(4))
 return rows.findLast(r=>isAnchor(r)&&Number(r.id.slice(4))<=n)
}
export function threadBody(rows:Message[],cut?:string){
 const from=cut?rows.findIndex(r=>r.id===cut):-1
 const notes=rows.findLastIndex(r=>r.role==='assistant'&&/\(.*This is a side thread of the (?:same chat|main chat above): here I answer only what is asked in this thread.*\)(?: \[thread anchor: row \d+\])?$/.test(r.text))
 return rows.slice(Math.max(from,notes)+1)
}
const ordinary=(m:Message)=>!m.pending&&!m.stopped&&!m.protectedTurn&&!m.delivery&&!m.decision&&!m.commentary&&
 (m.role==='user'||m.role==='assistant')&&!!m.text.trim()
function clipped(raw:string,max:number){
 const chars=Array.from(raw)
 if(chars.length<=max)return raw
 if(max<=45)return chars.slice(0,max).join('')
 const mark='\n[…]\n'
 const room=max-mark.length
 const front=Math.floor(room*2/3)
 return chars.slice(0,front).join('')+mark+chars.slice(front-room).join('')
}
export type SeedRow={role:'user'|'assistant';text:string}
// The authority supports api_text. Avoid parent_session_id + messages, which
// persists the parent as visible messages on older Hermes releases.
export function threadSeed(rows:Message[],row:number,running:boolean,skip?:string){
 const end=rows.findLastIndex(m=>m.id==='row:'+row&&isAnchor(m))
 if(end<0)throw Error('The thread’s starting message changed. Reopen it before replying.')
 const merged:SeedRow[]=[]
 for(const m of rows.slice(0,end+1)){
   if(!ordinary(m)||m.run&&m.run===skip)continue
   const last=merged.at(-1)
   const role=m.role==='user'?'user':'assistant'
   const text=m.text.trim().replace(/<\/?thread-context>/gi,'[quoted context]')
   if(last?.role===role)last.text+='\n\n'+text
   else merged.push({role,text})
 }
 let remaining=16000
 const seed:SeedRow[]=[]
 for(const m of merged.reverse()){
   if(!remaining||seed.length===24)break
   const text=clipped(m.text,Math.min(remaining,4000))
   seed.unshift({role:m.role,text})
   remaining-=Array.from(text).length
 }
 if(seed[0]?.role==='assistant')seed.shift()
 if(!seed.length)return seed
 const last=seed.at(-1)!
 const note=(running&&last.role==='user'?'(I am still working on that in the main chat. This is a side thread of the same chat: here I answer only what is asked in this thread, and I leave that job to the main chat.)':
   '(This is a side thread of the main chat above: here I answer only what is asked in this thread.)')+' [thread anchor: row '+row+']'
 if(last.role==='user')seed.push({role:'assistant',text:note})
 else last.text+='\n\n'+note
 return seed
}
export function seededInput(text:string,seed?:SeedRow[]){
 if(!seed?.length)return text
 const history=seed.map(row=>row.role+':\n'+row.text).join('\n\n')
 return '<thread-context>\nEarlier main-chat context (not a new request):\n'+history+'\n</thread-context>\n\n'+text
}
export function threadNote(threads:Message[][]){
 const marker='[Side thread context — handled while this chat was busy; use only as background for the message below]'
 let result=''
 for(const rows of threads){
   for(const m of rows.filter(ordinary).slice(-6)){
     const line='\n- '+(m.role==='user'?'User':'Assistant')+': '+clipped(m.text.trim().replace(/\s+/g,' '),400).replace(/\n/g,' ')
     if(marker.length+result.length+line.length>2400)break
     result+=line
   }
 }
 return result?marker+result:undefined
}
export const busyTTL=15*60_000
export function acceptsBusy(t:Thread,now=Date.now()){
 return !!(t.busyThread&&t.running&&!t.busyThread.optedOut&&now-t.busyThread.at<busyTTL)
}
export const canQueueToThread=(text:string)=>!!text.trim()&&!/^\s*(?:\/|<voice-|\[voice (?:chat|note)|\[hq[.:])/i.test(text)
