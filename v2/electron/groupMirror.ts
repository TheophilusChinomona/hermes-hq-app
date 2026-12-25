import {createHash} from 'node:crypto'
import {record,string} from '../src/shared/identity'
import {sharedGroupPhoto} from '../src/shared/appGroups'
import type {CanonicalProfileRow as Profile,Room,RoomEvent} from '../vendor/hermes/gateway-contract.generated'

export const groupMeta='hermes-bots-groups'
export const rosterMeta='hermes-bots'
export const roomChanged='The group changed on another device. Refresh it before continuing.'
export const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const roomPrefix='hq-app-'
export type Seat=Record<string,unknown>&{name:string;handle?:string;sourceScoped?:boolean;connectionId?:string;title?:string}
export type Entry=Record<string,unknown>&{id?:string;at:number;text:string;thread?:string;truncated?:boolean;from:{kind:'member'|'user';name:string;source?:string}}
export type AppRoom={
 id:string; key:string; name:string; roomId?:string;revision:number;holdDetection:boolean
 members:Seat[];log:Entry[];omitted:number;image?:string;raw:Record<string,unknown>
}
export type Mirror={
 envelope:Record<string,unknown>
 rooms:Map<string,AppRoom>
 raw:Map<string,unknown>
 deleted:Map<string,number>
 version:number
 editable:boolean
}
export const cleanName=(v:unknown)=>Array.from(string(v).trim()).slice(0,64).join('').trim()
const counter=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?v:0
export const seatId=(s:Seat)=>s.sourceScoped?(s.connectionId||'remote')+'::'+s.name:s.name
export const canDrive=(s:Seat)=>!s.sourceScoped&&!s.connectionId
export const handle=(s:Seat)=>s.handle||(s.name==='default'?'hermes':s.name)
export const oldKey=(name:string)=>'legacy-'+digest(name).slice(0,28)
export const roomId=(name:string,id?:string)=>roomPrefix+digest(id||oldKey(name)).slice(0,32)
export const memberGroups=(profile:Profile)=>{
 const meta=record(profile.ui_meta?.[rosterMeta])
 return [...new Set((Array.isArray(meta.groups)?meta.groups:[meta.group]).filter((v):v is string=>typeof v==='string'&&!!v.trim()))]
}
function readSeat(value:unknown):Seat|undefined{
 const raw=record(value)
 const name=string(raw.name).trim()
 if(!name||name.length>128)return
 return {...raw,name,handle:string(raw.handle)||undefined,title:string(raw.title)||undefined,
   ...(raw.sourceScoped||raw.connectionId?{sourceScoped:true,connectionId:string(raw.connectionId)}:{})}
}
function readEntry(raw:unknown):Entry|undefined{
 const v=record(raw),from=record(v.from)
 if(typeof v.text!=='string'||typeof v.at!=='number'||!Number.isFinite(v.at)||
   (from.kind!=='member'&&from.kind!=='user')||(from.kind==='member'&&!string(from.name)))return
 const e:Entry={...v,text:v.text,at:v.at,from:{...from,kind:from.kind,name:(string(from.name)||'You').slice(0,128)}}
 if(typeof v.id!=='string'||!v.id)delete e.id
 else e.id=v.id.slice(0,160)
 if(!string(v.thread))delete e.thread
 return e
}
export const entryKey=(e:Entry)=>e.id?'id:'+e.id:JSON.stringify([e.at,e.from.kind,e.from.name,e.from.source||'',e.thread?.startsWith('legacy-')?'legacy':e.thread||'legacy',e.text])
export const entryId=(e:Entry)=>e.id||'legacy-'+digest(entryKey(e)).slice(0,32)
export function combineLog(left:Entry[],right:Entry[]){
 const byKey=new Map<string,Entry>()
 for(const e of [...left,...right]){
   const key=entryKey(e)
   const old=byKey.get(key)
   if(!old||old.truncated&&!e.truncated)byKey.set(key,e)
 }
 return [...byKey.values()].sort((a,b)=>a.at-b.at)
}
export function retainLog(log:Entry[]){
 let start=log.length,chars=0
 while(start>0&&log.length-start<400&&chars+log[start-1].text.length<=256000)chars+=log[--start].text.length
 return log.slice(start)
}
export function appRoom(name:string,members:Seat[],id?:string):AppRoom{
 return {id:roomId(name,id),key:id?'id:'+id:'name:'+name,name,roomId:id,revision:0,members,
   log:[],omitted:0,raw:{},holdDetection:true}
}
export function parseMirror(rows:Profile[]):Mirror{
 const def=rows.find(r=>r.name==='default')??rows.find(r=>r.is_default)
 const raw=def?.ui_meta?.[groupMeta]
 const envelope=record(raw)
 const version=counter(envelope.version)||1
 const mirror:Mirror={version,envelope,deleted:new Map(),raw:new Map(),rooms:new Map(),
    editable:(envelope.version==null||!!counter(envelope.version))&&version<=3&&(raw==null||raw===envelope)&&(envelope.rooms==null||envelope.rooms===record(envelope.rooms))}
 const {deleted,rooms}=mirror
 const tomb=envelope.deleted
 if(Array.isArray(tomb))for(const name of tomb){
   if(typeof name==='string')deleted.set('name:'+name,0)
   else mirror.editable=false
 }
 if(!Array.isArray(tomb)){
   if(tomb!=null&&record(tomb)!==tomb)mirror.editable=false
   for(const [key,rev] of Object.entries(record(tomb)))deleted.set(version<3?'name:'+key:key,version===1?0:counter(rev))
 }
 const suppressed=new Set<string>()
 const byName=new Map<string,AppRoom>()
 for(const [key,value] of Object.entries(record(envelope.rooms))){
   const v=record(value),name=cleanName(version<3?key:v.name)
   if(!name||v.log!=null&&!Array.isArray(v.log)||v.members!=null&&!Array.isArray(v.members)){
     mirror.raw.set(key,value)
     mirror.editable=false
     continue
   }
   const members=(Array.isArray(v.members)?v.members:[]).map(readSeat).filter((x):x is Seat=>!!x)
   if(Array.isArray(v.members)&&members.length!==v.members.length)mirror.editable=false
   const room=appRoom(name,members,string(v.roomId).slice(0,128)||undefined)
   room.raw={...v,name}
   room.holdDetection=v.holdDetection!==false
   room.revision=counter(v.revision)
   room.omitted=counter(v.omitted)
   if(sharedGroupPhoto(v.image))room.image=v.image
   const entries=(Array.isArray(v.log)?v.log:[]).map(readEntry).filter((e):e is Entry=>!!e)
   if(Array.isArray(v.log)&&entries.length!==v.log.length)mirror.editable=false
   room.log=combineLog([],entries)
   if(mirror.raw.has(room.key))mirror.editable=false
   mirror.raw.set(room.key,room.raw)
   const gone=deleted.get(room.key)
   if(gone!=null&&(room.roomId||gone>=room.revision)){suppressed.add(name);continue}
   if(byName.has(name))mirror.editable=false
   rooms.set(room.id,room)
   byName.set(name,room)
 }
 // Pre-v3 gateways may only have groups on the individual profile rows.
 for(const p of rows)for(const name of memberGroups(p)){
   if(!name||cleanName(name)!==name||suppressed.has(name))continue
   let room=byName.get(name)
   if(!room){
     if(deleted.has('name:'+name))continue
     room=appRoom(name,[])
     rooms.set(room.id,room)
     byName.set(name,room)
   }
   if(!room.members.some(m=>m.name===p.name&&canDrive(m)))room.members.push({name:p.name})
 }
 for(const room of rooms.values()){
   const members=new Map(room.members.map(s=>[seatId(s),s]))
   room.members=[...members.values()]
 }
 return mirror
}
export function identity(room:AppRoom){
 return digest([room.key,room.name,room.holdDetection,room.members.map(s=>[seatId(s),s.handle??'',canDrive(s)])])
}
export function roomRevision(room:AppRoom){
 return Number.parseInt(digest([identity(room),room.revision]).slice(0,12),16)
}
export function renamed(room:AppRoom,name:string){
 const id=room.roomId||oldKey(room.name)
 return {...room,roomId:id,key:'id:'+id,name}
}
export function truncate(text:string,limit:number){
 if(text.length<=limit)return text
 const cut='… [truncated]'
 return text.slice(0,limit-cut.length).replace(/[\ud800-\udbff]$/,'')+cut
}
export function pythonSize(value:unknown):number{
 if(value==null)return 4
 if(typeof value==='boolean')return value?4:5
 if(typeof value==='number')return String(value).length
 if(typeof value==='string'){
  let total=2
  for(let i=0;i<value.length;i++){
   const c=value.charCodeAt(i)
   if(c===0x08||c===0x09||c===0x0a||c===0x0c||c===0x0d||c===0x22||c===0x5c)total+=2
   else if(c<0x20||c>=0x80)total+=6
   else total+=1
  }
  return total
 }
 if(Array.isArray(value)){
  let total=2
  for(let i=0;i<value.length;i++)total+=pythonSize(value[i])
  return total+Math.max(0,value.length-1)*2
 }
 const entries=Object.entries(value as Record<string,unknown>).filter(([,v])=>v!==undefined)
 let total=2
 for(const [k,v] of entries)total+=pythonSize(k)+2+pythonSize(v)
 return total+Math.max(0,entries.length-1)*2
}
const syncTombstones=64
export function envelopeFor(mirror:Mirror,before:AppRoom|undefined,room:AppRoom|undefined,revision:number){
 if(!mirror.editable)throw Error('This version cannot safely update this group data.')
 const rooms=new Map(mirror.raw)
 const deleted=new Map(mirror.deleted)
 const rev=Math.max(revision,(before?.revision??0)+1)
 if(before&&before.key!==room?.key){
   rooms.delete(before.key)
   deleted.set(before.key,rev)
 }
 const exportRoom=(v:AppRoom,log:Entry[])=>{
   if(deleted.has(v.key)&&v.key.startsWith('id:'))throw Error(roomChanged)
   deleted.delete(v.key)
   const members=v.members.map(m=>({...m}))
   return {...v.raw,...(v.image?{image:v.image}:{}),name:v.name,...(v.roomId?{roomId:v.roomId}:{}),revision:rev,holdDetection:v.holdDetection,
      members,omitted:Math.max(v.omitted,v.log.length-log.length),log:log.map(e=>{
        const text=truncate(e.text,1200)
        return {...e,text,...(text!==e.text?{truncated:true}:{})}
      })}
 }
 const cappedDeleted=()=>deleted.size<=syncTombstones?deleted:new Map(
   [...deleted.entries()].sort((a,b)=>b[1]!==a[1]?b[1]-a[1]:a[0]<b[0]?-1:a[0]>b[0]?1:0).slice(0,syncTombstones)
 )
 const build=()=>({...mirror.envelope,version:3,rooms:Object.fromEntries(rooms),deleted:Object.fromEntries(cappedDeleted()),updatedAt:Date.now()})
 const log=room?.log.slice(-16)??[]
 if(room)rooms.set(room.key,exportRoom(room,log))
 while(room&&log.length>1&&pythonSize(build())>48000){
   log.shift()
   rooms.set(room.key,exportRoom(room,log))
 }
 // Photos give way before a conversation does, the quietest group's first, as on the iPhone. A device that already has
 // the photo of another group keeps showing it, because nothing else changed there.
 const lastAt=(v:AppRoom)=>v.log.at(-1)?.at??0
 const photos=room?[...mirror.rooms.values()].filter(v=>v.key!==room.key&&v.id!==room.id&&v.image).concat(room.image?[room]:[])
   .sort((a,b)=>lastAt(a)-lastAt(b)):[]
 while(room&&photos.length&&pythonSize(build())>48000){
   const quiet=photos.shift()!
   if(quiet===room){
     const {image:_photo,...raw}=room.raw
     rooms.set(room.key,exportRoom({...room,raw,image:undefined},log))
   }else{
     const {image:_photo,...raw}=record(rooms.get(quiet.key))
     rooms.set(quiet.key,raw)
   }
 }
 if(pythonSize(build())>48000)
   throw Error('The shared group history is full. Other groups were left unchanged.')
 return build()
}
export function roomDescriptor(room:AppRoom):Room&{appPhoto?:string;appKey?:string}{
 return {room_id:room.id,name:room.name,appPhoto:room.image,appKey:room.key,authority_gateway_id:'this-app',authority_epoch:1,revision:roomRevision(room),
   created_at:(room.log[0]?.at??0)/1000,updated_at:(room.log.at(-1)?.at??0)/1000,latest_seq:room.log.length,
   members:room.members.map(s=>({member_id:seatId(s),profile:canDrive(s)?s.name:null,display_name:string(s.title)||s.name,
    handle:handle(s),target:canDrive(s)?{kind:'local',profile:s.name}:{kind:'peer'}}))}
}
export function roomEvent(room:AppRoom,e:Entry,index:number):RoomEvent{
 const member=e.from.kind==='member'
 return {room_id:room.id,event_id:entryId(e),seq:index+1,kind:member?'message.member':'message.user',
  actor:{kind:e.from.kind,id:member?e.from.name:e.from.source==='cron'?'cron:scheduled':'user',...(member?{profile:e.from.name}:{})},
  created_at:e.at/1000,payload:{text:e.text,thread_id:e.thread||'legacy',...(Array.isArray(e.reactions)?{reactions:e.reactions}:{})}}
}
