import {isDeepStrictEqual} from 'node:util'
import type {CanonicalProfileRow as Profile,CanonicalProfilesResult,ProfilesConfigureResult} from '../vendor/hermes/gateway-contract.generated'
import type {Hermes} from './gateway'
import {SealedFile,type VaultCipher} from './continuity'
import {record} from '../src/shared/identity'
import {sharedGroupPhoto} from '../src/shared/appGroups'
import {appRoom,canDrive,combineLog,digest,entryId,envelopeFor,groupMeta,identity,memberGroups,parseMirror,retainLog,roomChanged,roomRevision,rosterMeta,seatId,type AppRoom,type Entry,type Mirror,type Seat} from './groupMirror'

export type RoomTurn={id:string;signature:string;author:string;owner:string;session:string;before:number;thread:string;last:string;start:number;generation?:number;admission?:string;members:string;stopped?:boolean}
export type Round={thread:string;entry:string;members:string;round:number;queue:string[];spoke:number;posted:number;failed:string[];took:number}
export type Activity={at:number;who?:string;text:string}
export type SavedGroup={
 dismissals?:import('../src/shared/appGroups').AppStatus['dismissals']
 log:Entry[]
 holds:string[]
 /** A photo the shared copy had no space for, shown here until that room changes elsewhere. */
 photo?:{image:string;revision:number}
 activity:Activity[]
 sessions:Record<string,{sid:string;owner:string;anchor?:string}>
 waiting?:RoomTurn
 pending:Round[]
 error?:string
 retry?:string
}
const empty=():SavedGroup=>({log:[],holds:[],sessions:{},activity:[],pending:[]})
export const sessionKey=(thread:string,name:string)=>digest([thread,name])
const conflict='Another client is editing this group. Refresh it before trying again.'
const unsupported='This gateway could not save the group changes. Refresh and check the group.'
export class GroupRepository {
 private owner=''
 private current=0
 private tail=Promise.resolve()
 private files=new Map<string,SealedFile<SavedGroup>>()
 private stored=new Map<string,SavedGroup>()
 private rooms=new Map<string,AppRoom>()
 private paths=new Map<string,string>()
 constructor(private gateway:Hermes,private root:string,private cipher:VaultCipher,private ownerFor:(profile:string)=>string|undefined,private writable:()=>boolean){}
 get ids(){return [...this.rooms.keys()]}
 // A mirror can intentionally retain seats for deleted Bots. Delivery also
 // requires a current registry row for the same connected profile.
 available(name:string){
   const connected=this.gateway.profiles.rows.get(name)
   return !!connected&&this.paths.has(name)&&this.paths.get(name)===connected.path
 }
 account(name:string){
  const id=this.ownerFor(name)
  if(!id)throw Error('Reconnect to the original Bot before continuing this group.')
  return digest([name,id])
 }
 guard(){
  if(!this.writable()||this.owner!==this.account('default'))throw Error('Reconnect to the original gateway to continue this group.')
 }
 clear(){
  this.current++
  this.rooms.clear();this.stored.clear();this.files.clear();this.paths.clear()
  this.owner=''
 }
 private lock<T>(work:()=>Promise<T>){
  const epoch=this.current
  const go=this.tail.then(()=>{
    if(epoch!==this.current)throw Error(roomChanged)
    return work()
  })
  this.tail=go.then(()=>{},()=>{})
  return go
 }
 private checkOwner(){
   const value=this.account('default')
   if(this.owner&&value!==this.owner)this.clear()
   this.owner=value
 }
 saved(id:string){
  const found=this.stored.get(id)
  if(found)return found
  const file=new SealedFile<SavedGroup>(this.root,this.cipher,'app-group-'+digest([this.owner,id]))
  const stored=file.read()??empty()
  this.files.set(id,file)
  this.stored.set(id,stored)
  return stored
 }
 save(id:string){
   this.guard()
   const data=this.saved(id)
   data.activity=data.activity.slice(-50)
   this.files.get(id)!.save(data)
 }
 activity(id:string,text:string,who?:string){
   const state=this.saved(id)
   state.activity.push({at:Date.now(),who,text})
   state.activity=state.activity.slice(-50)
 }
 room(id:string):AppRoom{
   const room=this.rooms.get(id)
   if(!room||this.owner!==this.account('default'))throw Error(roomChanged)
   return room
 }
 private absorb(mirror:Mirror){
   const next=new Map<string,AppRoom>()
   for(const [id,v] of mirror.rooms){
     const room={...v}
     // Only extend a room present on this account. A tombstone always wins.
     const local=this.saved(id)
     room.log=retainLog(combineLog(local.log,room.log))
     if(!room.image&&local.photo?.revision===room.revision&&sharedGroupPhoto(local.photo.image))room.image=local.photo.image
     const seats=new Set(room.members.map(seatId))
     const holds=local.holds.filter(name=>seats.has(name))
     if(holds.length!==local.holds.length||!isDeepStrictEqual(room.log,local.log)){
        local.log=room.log
        local.holds=holds
        if(this.writable())this.save(id)
     }
     next.set(id,room)
   }
   this.rooms=next
 }
 async pull(){
   return this.lock(async()=>{
     this.checkOwner()
     const {mirror}=await this.read()
     this.absorb(mirror)
     return [...this.rooms.values()]
   })
 }
 private async read(){
   const epoch=this.current
   const client=this.gateway.client('default')
   const result=await client.request<CanonicalProfilesResult>('profiles.list',{include_sessions:false})
   if(epoch!==this.current||this.account('default')!==this.owner||client!==this.gateway.client('default'))throw Error(roomChanged)
   const rows=result.profiles
   if(!Array.isArray(rows))throw Error('Refresh the Bot list before opening the group.')
   const profile=rows.find(r=>r.name==='default')??rows.find(r=>r.is_default)
   if(!profile)throw Error('Refresh the Bot list before opening the group.')
   this.paths=new Map(rows.map(row=>[row.name,row.path]))
   return {rows,profile,mirror:parseMirror(rows)}
 }
 async fresh(id:string){
   return this.lock(async()=>{
     this.guard()
     const {mirror}=await this.read()
     this.absorb(mirror)
     return this.room(id)
   })
 }
 private async write(row:Profile,key:string,value:unknown){
   this.guard()
   const revision=row.ui_meta_revisions?.[key]??0
   if(!row.ui_meta_revisions){
     const fresh=(await this.read()).rows.find(r=>r.name===row.name)
     if(!fresh||!isDeepStrictEqual(fresh.ui_meta?.[key],row.ui_meta?.[key]))return false
   }
   this.guard()
   const client=this.gateway.client('default')
   const reply=await client.request<ProfilesConfigureResult>('profiles.configure',{
     name:row.name,ui_meta:{[key]:value},...(row.ui_meta_revisions?{ui_meta_expected_revisions:{[key]:revision}}:{})
   })
   this.guard()
   if(client!==this.gateway.client('default'))throw Error(roomChanged)
   if(reply.applied?.ui_meta_conflicts&&Object.hasOwn(reply.applied.ui_meta_conflicts,key))return false
   if(!reply.applied?.ui_meta)throw Error(unsupported)
   const written=reply.applied.ui_meta_revisions?.[key]
   if(written!==undefined&&row.ui_meta_revisions&&written!==revision+1)throw Error(conflict)
   return true
 }
 private async membership(row:Profile,was:string[],to:string[]){
   const meta=record(row.ui_meta?.[rosterMeta])
   if(row.ui_meta?.[rosterMeta]!=null&&row.ui_meta[rosterMeta]!==meta||
      meta.groups!=null&&(!Array.isArray(meta.groups)||meta.groups.some(v=>typeof v!=='string'||!v.trim())))throw Error(unsupported)
   if(!isDeepStrictEqual(memberGroups(row),was))throw Error(conflict)
   if(!await this.write(row,rosterMeta,{...meta,groups:to}))throw Error(conflict)
   const latest=(await this.read()).rows.find(r=>r.name===row.name)
   if(!latest||!isDeepStrictEqual(memberGroups(latest),to))throw Error(unsupported)
 }
 // A name or membership change is a small transaction across the member
 // profiles and the mirror. Undo only our own membership changes on failure.
 async change(input:{id:string;expected?:number;create?:{name:string;members:Seat[];roomId:string;image?:string};modify?:(room:AppRoom)=>AppRoom|undefined}){
   return this.lock(async()=>{
     this.checkOwner();this.guard()
     const {rows,profile,mirror}=await this.read()
     this.absorb(mirror)
     const before=this.rooms.get(input.id)
     const {create}=input
     if(create&&before){
       if(before.name===create.name&&before.members.map(s=>s.name).join('\n')===create.members.map(s=>s.name).join('\n'))return before
       throw Error(conflict)
     }
     if(!create&&(!before||roomRevision(before)!==input.expected))throw Error(roomChanged)
     if(before&&(this.saved(before.id).pending.length||this.saved(before.id).waiting))throw Error('Finish the group discussion first.')
     const next=create?{...appRoom(create.name,create.members,create.roomId),image:create.image}:input.modify?.(before!)
     if(next&&!isDeepStrictEqual(next.members,before?.members)&&next.members.some(m=>canDrive(m)&&!this.paths.has(m.name)))
       throw Error('A member is no longer available. Refresh the Bot list and review the group.')
     if(next&&[...this.rooms.values()].some(r=>r.id!==input.id&&r.name.toLowerCase()===next.name.toLowerCase()))throw Error('This group name is already in use.')
     const revision=(profile.ui_meta_revisions?.[groupMeta]??0)+1
     const data=envelopeFor(mirror,before,next,revision)
     const changes=rows.flatMap(row=>{
       const was=memberGroups(row)
       const members=next?.members.filter(canDrive)??[]
       const keep=members.some(s=>s.name===row.name)
       const to=before?was.filter(n=>n!==before.name):[...was]
       if(next&&keep&&!to.includes(next.name))to.push(next.name)
       if(next?.name===before?.name&&before&&keep&&was.includes(before.name))return []
       if(isDeepStrictEqual(was,to))return []
       return [{row,was,to}]
     })
     const applied:typeof changes=[]
     let published=false
     try{
       for(const c of changes){
         await this.membership(c.row,c.was,c.to)
         applied.push(c)
       }
       if(!await this.write(profile,groupMeta,data))throw Error(conflict)
       published=true
     }catch(e){
       // A transport error can arrive after the write. Check the actual key
       // before reverting any Bot and leave newer edits on other devices alone.
       const latest=await this.read()
       const saved=latest.profile.ui_meta?.[groupMeta]
       if(isDeepStrictEqual(saved,JSON.parse(JSON.stringify(data))))published=true
       else{
         let incomplete=false
         for(const c of applied.reverse()){
           const row=latest.rows.find(r=>r.name===c.row.name)
           if(row&&isDeepStrictEqual(memberGroups(row),c.to)){
             try{await this.membership(row,c.to,c.was)}catch{incomplete=true}
           }else incomplete=true
         }
         if(incomplete)throw Error('Some Bot memberships changed during save. Review the group on this gateway.')
         throw e
       }
     }
     const check=await this.read()
     if(!published||next&&!check.mirror.rooms.has(next.id)||!next&&check.mirror.rooms.has(input.id))throw Error(unsupported)
     if(next)this.keepPhotos(next,data)
     this.absorb(check.mirror)
     if(!next){
       this.files.get(input.id)?.clear()
       this.stored.delete(input.id);this.files.delete(input.id)
       return
     }
     return this.room(next.id)
   })
 }
 // A photo the shared copy had to give up stays visible here, in this group and in any other that made room for it.
 private keepPhotos(next:AppRoom,written:ReturnType<typeof envelopeFor>){
   for(const room of this.rooms.values())if(room.id!==next.id)this.keepPhoto(room,written)
   this.keepPhoto(next,written)
 }
 private keepPhoto(room:AppRoom,written:ReturnType<typeof envelopeFor>){
   const stored=record(record(written.rooms)[room.key])
   const local=this.saved(room.id)
   const photo=room.image&&!stored.image?{image:room.image,revision:Number(stored.revision)}:undefined
   if(isDeepStrictEqual(photo,local.photo))return
   local.photo=photo
   this.save(room.id)
 }
 // The photo is independent of a discussion, so it never waits for one. Only the newest shared copy is changed.
 async photo(id:string,image:string|null){
   return this.lock(async()=>{
     for(let attempt=0;attempt<4;attempt++){
       this.checkOwner();this.guard()
       const {profile,mirror}=await this.read()
       this.absorb(mirror)
       const room=this.room(id)
       const {image:_photo,...raw}=room.raw
       const next={...room,raw,image:image??undefined}
       const data=envelopeFor(mirror,room,next,(profile.ui_meta_revisions?.[groupMeta]??0)+1)
       if(!await this.write(profile,groupMeta,data))continue
       const check=await this.read()
       const stored=check.mirror.rooms.get(id)
       const written=record(record(data.rooms)[next.key]).image
       if(!stored||stored.image!==written)throw Error(unsupported)
       this.keepPhotos(next,data)
       this.absorb(check.mirror)
       return {room:this.room(id),shared:written===next.image}
     }
     throw Error(conflict)
   })
 }
 // Retry a log append on a newer revision only when the identity is intact.
 async append(id:string,signature:string,entry:Entry){
   return this.lock(async()=>{
     for(let attempt=0;attempt<4;attempt++){
       this.guard()
       const {profile,mirror}=await this.read()
       this.absorb(mirror)
       const room=this.room(id)
       if(identity(room)!==signature)throw Error(roomChanged)
       const existing=room.log.find(e=>entryId(e)===entryId(entry))
       if(existing){
         if(existing.from.kind!==entry.from.kind||existing.from.name!==entry.from.name||!existing.truncated&&existing.text!==entry.text)throw Error(conflict)
         return room
       }
       const log=retainLog(combineLog(room.log,[entry]))
       const next={...room,log}
       const data=envelopeFor(mirror,room,next,(profile.ui_meta_revisions?.[groupMeta]??0)+1)
       if(!await this.write(profile,groupMeta,data))continue
       const check=await this.read()
       const stored=check.mirror.rooms.get(id)
       if(!stored||!stored.log.some(e=>entryId(e)===entryId(entry)))throw Error(unsupported)
       this.saved(id).log=log
       this.keepPhotos(next,data)
       this.save(id)
       this.absorb(check.mirror)
       return this.room(id)
     }
     throw Error(conflict)
   })
 }
}
