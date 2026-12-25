import {appGroup,sharedGroupPhoto,type GroupState,type LocalGroupRequest} from '../src/shared/appGroups'
import {roomHandles,type RoomRequest} from '../src/shared/rooms'
import {localMemberProfile,record,string} from '../src/shared/identity'
import {randomUUID} from 'node:crypto'
import type {Ops,RpcName} from '../src/shared/types'
import type {GroupsCapabilitiesResult,GroupsListResult,Room} from '../vendor/hermes/gateway-contract.generated'
import type {VaultCipher} from './continuity'
import type {Hermes} from './gateway'
import {AppGroupDriver} from './groupDriver'
import {cleanName,canDrive,handle,memberGroups,groupMeta,renamed,roomChanged,roomDescriptor,roomEvent,roomId,roomRevision,seatId,type AppRoom,type Seat} from './groupMirror'
import {GroupRepository} from './groupRepository'

const absent=(e:unknown)=>Number(record(e).code)===-32601||/unknown method|method not found|not implemented|no such method|unsupported method/i.test(String(e))
const fallback={methods:[] as string[],driver:false,seatable_profiles:[] as string[]}
export class AppGroups{
 readonly repo:GroupRepository
 readonly driver:AppGroupDriver
 private hosted=new Set<string>()
 private haveAppGroups=false
 private lastRead=0
 constructor(private hermes:Hermes,root:string,cipher:VaultCipher,owner:(name:string)=>string|undefined,
     private writable:()=>boolean,private refresh:()=>void){
    this.repo=new GroupRepository(hermes,root,cipher,owner,writable)
    this.driver=new AppGroupDriver(this.repo,hermes,refresh)
 }
 close(){
   this.driver.close()
   this.repo.clear()
   this.haveAppGroups=false
   this.hosted.clear()
 }
 isApp(id:unknown):id is string{return typeof id==='string'&&appGroup(id)&&!this.hosted.has(id)}
 private async features(){
   try{
     const cap=await this.hermes.rpc('default','groups.capabilities',{}) as GroupsCapabilitiesResult
     return {...cap,appGroups:true}
   }catch(e){
     if(!absent(e))throw e
     return {...fallback,appGroups:true}
   }
 }
 private async hostedRooms():Promise<Room[]>{
   const rooms:Room[]=[]
   const seen=new Set<string>()
   let offset=0
   for(let page=0;page<100;page++){
     let result:GroupsListResult
     try{result=await this.hermes.rpc('default','groups.list',offset?{offset}:{}) as GroupsListResult}
     catch(e){
       if(!offset && !this.hosted.size && absent(e))return []
       throw e
     }
     if(!Array.isArray(result.rooms))throw Error(roomChanged)
     for(const room of result.rooms){
       if(!room?.room_id || seen.has(room.room_id) || !Array.isArray(room.members))throw Error(roomChanged)
       seen.add(room.room_id)
       rooms.push(room)
     }
     const next=result.next_offset
     if(next==null)return rooms
     if(!Number.isSafeInteger(next)||next<=offset||!result.rooms.length)throw Error(roomChanged)
     offset=next
   }
   throw Error('Could not verify the complete group list. Refresh and try again.')
 }
 // The editor may have missed a newly created group, a second page or a
 // background approval. Re-read both rosters here without waking a driver.
 async assertMemberIdle(profile:string,renaming:boolean){
   const error=(name:string)=>Error('Finish pending replies and requests in '+name+' first.')
   const hosted=await this.hostedRooms()
   const includes=(room:Room)=>!room.disbanded_at&&room.members.some(m=>localMemberProfile(m)===profile)
   for(const room of hosted){
     if(!includes(room))continue
     const state=await this.hermes.rpc('default','groups.state',{room_id:room.room_id}) as GroupState
     if(state.room?.room_id!==room.room_id || !Array.isArray(state.room.members))throw Error(roomChanged)
     if(!includes(state.room))continue
     const driver=state.driver_status
     if(driver?.working || driver?.blocked || driver?.pending_actions?.length || driver?.member_activity?.length)
       throw error(state.room.name)
   }
   for(const room of await this.repo.pull()){
     if(hosted.some(r=>r.room_id===room.id)||!room.members.some(m=>canDrive(m)&&m.name===profile))continue
     if(renaming)throw Error('Remove this Bot from its Mac-only groups before changing the handle.')
     const saved=this.repo.saved(room.id)
     if(saved.waiting||saved.pending.length||saved.retry||saved.error)throw error(room.name)
   }
   if(this.driver.busy)throw Error('Finish the group discussion first.')
 }
 /** A deleted Bot's seat leaves the groups it was in, as on iPhone. One group that can't change never stops the
  *  others. False when a group still lists it: a gateway-hosted one needs two members, so a smaller one keeps its record. */
 async forgetMember(profile:string){
   let left=true
   const each=async<T>(rooms:Promise<T[]>,change:(room:T)=>Promise<unknown>|false|undefined)=>{
     try{
       for(const room of await rooms)try{if(await change(room)===false)left=false}catch{left=false}
     }catch{left=false}
   }
   await each(this.repo.pull(),room=>{
     if(!this.isApp(room.id)||!room.members.some(m=>canDrive(m)&&m.name===profile))return
     return this.repo.change({id:room.id,expected:roomRevision(room),
       modify:r=>({...r,members:r.members.filter(m=>!(canDrive(m)&&m.name===profile))})})
   })
   await each(this.hostedRooms(),room=>{
     const rest=room.members.filter(m=>localMemberProfile(m)!==profile)
     if(room.disbanded_at||rest.length===room.members.length)return
     if(rest.length<2||rest.some(m=>!localMemberProfile(m)))return false
     return this.hermes.rpc('default','groups.members.update',{room_id:room.room_id,event_id:randomUUID(),expected_revision:room.revision,
       members:rest.map(m=>({member_id:m.member_id||m.profile!,profile:m.profile!,handle:m.handle||m.profile!,
         display_name:m.display_name||m.profile!,target:{kind:'local',profile:m.profile!}}))})
   })
   this.refresh()
   return left
 }
 private async list(){
   const hosted=await this.hostedRooms()
   this.hosted=new Set(hosted.map(r=>r.room_id))
   const rows=[...this.hermes.profiles.rows.values()]
   const hasGroups=this.haveAppGroups||rows.some(r=>r.ui_meta?.[groupMeta]||memberGroups(r).length)
   let extra:Room[]=[]
   if(hasGroups){
     const rooms=await this.repo.pull()
     this.lastRead=Date.now()
     this.haveAppGroups=rooms.length>0
     for(const room of rooms){
       if(!this.isApp(room.id))continue
       if(this.writable()&&!this.repo.saved(room.id).error)this.driver.wake(room.id)
       extra.push(roomDescriptor(room))
     }
   }
   return {rooms:[...hosted,...extra]}
 }
 private seats(input:unknown,old?:AppRoom,least=2){
   if(!Array.isArray(input)||input.length<least||input.length>6||new Set(input).size!==input.length||
     input.some(id=>typeof id!=='string'||!this.hermes.profiles.rows.has(id)))throw Error('Choose two to six available Bots on the same gateway.')
   if(old?.members.some(m=>!canDrive(m)))throw Error('This group also has members on another gateway. Change the members on the original device.')
   const handles=roomHandles(input,Object.fromEntries((old?.members??[]).map(m=>[m.name,handle(m)])))
   return input.map((s:string):Seat=>{
     const row=this.hermes.profiles.rows.get(s)!
     const was=old?.members.find(m=>m.name===s)
     return {...was,name:s,handle:handles[s],title:was?.title||string(record(row.ui_meta?.['hermes-bots']).title)||row.display_name||s}
   })
 }
 async perform(q:LocalGroupRequest){
   if(!this.writable())throw Error('Allow changes to this gateway first.')
   if(q.action==='create'){
     // One Bot can start a group of its own from Add to Group Chat. The gateway hosts two or more.
     const solo=q.solo===true
     const members=this.seats(q.members,undefined,solo?1:2)
     if(solo&&members.length!==1)throw Error('Choose one Bot.')
     if(q.image!==undefined&&!sharedGroupPhoto(q.image))throw Error('Choose a smaller group photo.')
     const name=cleanName(q.name)
     if(!name||name!==q.name||!/^[a-f0-9-]{36}$/.test(q.id))throw Error('Choose a group name of up to 64 characters.')
     const id=roomId(name,q.id)
     if(!this.isApp(id))throw Error(roomChanged)
     const cap=await this.features()
     if(!solo&&cap.driver&&cap.methods?.includes('groups.create')&&members.every(s=>!cap.seatable_profiles||cap.seatable_profiles.includes(s.name)))
       throw Error('The gateway can now host these members. Reopen New group chat.')
     const room=await this.repo.change({id,create:{name,members,roomId:q.id,image:q.image}})
     this.haveAppGroups=true
     this.refresh()
     return {room:roomDescriptor(room!)}
   }
   if(!this.isApp(q.id))throw Error(roomChanged)
   if(q.action==='photo'){
     if(q.image!==null&&!sharedGroupPhoto(q.image))throw Error('Choose a smaller group photo.')
     const {room,shared}=await this.repo.photo(q.id,q.image)
     this.refresh()
     return {room:roomDescriptor(room),...(shared?{}:{photoHere:true})}
   }
   if(q.action==='membership'&&typeof q.member==='boolean'&&typeof q.profile==='string'){
     // One Bot joins or leaves. Seats on other gateways and every other member stay as they are.
     const {profile,member}=q
     if(!this.hermes.profiles.rows.has(profile))throw Error('Choose an available Bot on this gateway.')
     const before=await this.repo.fresh(q.id)
     const seated=before.members.some(m=>canDrive(m)&&m.name===profile)
     if(seated===member)return {room:roomDescriptor(before)}
     if(member&&before.members.length>=6)throw Error('A group chat can have up to 6 bots.')
     if(!member&&before.members.length<=2)throw Error('A group chat needs at least 2 bots, so none can be removed.')
     const room=await this.repo.change({id:q.id,expected:roomRevision(before),modify:r=>{
       if(!member)return {...r,members:r.members.filter(m=>!canDrive(m)||m.name!==profile)}
       const used=Object.fromEntries(r.members.map(m=>[seatId(m),handle(m)]))
       const row=this.hermes.profiles.rows.get(profile)!
       const seat:Seat={name:profile,handle:roomHandles([profile],used)[profile],
         title:string(record(row.ui_meta?.['hermes-bots']).title)||row.display_name||profile}
       return {...r,members:[...r.members,seat]}
     }})
     this.refresh()
     return {room:roomDescriptor(room!)}
   }
   if(q.action==='holds'&&typeof q.enabled==='boolean'){
     const room=await this.repo.change({id:q.id,expected:q.revision,modify:r=>({...r,holdDetection:q.enabled})})
     this.refresh()
     return {room:roomDescriptor(room!)}
   }
   if(q.action==='reconcile'){
     await this.repo.fresh(q.id)
     this.driver.reconcile(q.id,q.turn)
     return {room:roomDescriptor(this.repo.room(q.id))}
   }
   if(q.action==='retry'){
     await this.repo.fresh(q.id)
     this.driver.retry(q.id,q.entry)
     return {room:roomDescriptor(this.repo.room(q.id))}
   }
   throw Error('Unknown group action.')
 }
 async state(id:string):Promise<GroupState>{
   if(Date.now()-this.lastRead>4000&&!this.driver.busy){
     await this.repo.pull()
     this.lastRead=Date.now()
   }
   const data=this.repo.saved(id),room=this.repo.room(id)
   const working=!!(data.waiting||data.pending.length)&&!data.error
   return {room:roomDescriptor(room),context:null,
     driver_status:{running:true,working,blocked:!!data.waiting&&!!data.error,counts:{},peer_routes:[],last_error:data.error,
       member_activity:data.waiting?[{member_id:data.waiting.author,status:'working'}]:[],pending_actions:[]},
     app:{prompts:this.driver.current(id),dismissals:data.dismissals,holds:data.holds,holdDetection:room.holdDetection,omitted:room.omitted,activity:data.activity,retry:data.retry,reconcile:data.error?data.waiting?.id:undefined}}
 }
 async control(q:RoomRequest){
   if(q.action!=='disband'||!this.isApp(q.id))throw Error('This action requires a hosted group.')
   const room=await this.repo.fresh(q.id)
   if(room.name!==q.name||room.log.length!==q.last||roomRevision(room)!==q.revision)throw Error(roomChanged)
   await this.repo.change({id:q.id,expected:q.revision,modify:()=>undefined})
   this.refresh()
   return {closed:true}
 }
 async rpc(profile:string,method:RpcName,p:Record<string,unknown>){
   if(!method.startsWith('groups.'))return this.hermes.rpc(profile,method,p)
   if(profile!=='default'||'profile' in p)throw Error('Choose the primary gateway for groups.')
   if(method==='groups.capabilities')return this.features()
   if(method==='groups.list')return this.list()
   const id=p.room_id
   if(!this.isApp(id))return this.hermes.rpc(profile,method,p)
   const room=this.repo.room(id)
   switch(method){
    case 'groups.state':return this.state(id)
    case 'groups.log':{
      const start=Math.max(0,Number(p.since_seq)||0),end=start+Math.max(1,Math.min(500,Number(p.limit)||180))
      const events=room.log.slice(start,end).map((e,i)=>roomEvent(room,e,start+i))
      return {events,latest_seq:room.log.length,cursor:start+events.length,has_more:end<room.log.length}
    }
    case 'groups.rename':{
      const name=cleanName(p.name)
      if(!name||name!==p.name)throw Error('Choose a name of up to 64 characters.')
      const updated=await this.repo.change({id,expected:roomRevision(room),modify:r=>renamed(r,name)})
      this.refresh()
      return {room:roomDescriptor(updated!)}
    }
    case 'groups.members.update':{
      const members=this.seats(Array.isArray(p.members)?p.members.map(m=>record(m).profile):[],room)
      const updated=await this.repo.change({id,expected:Number(p.expected_revision),modify:r=>({...r,members})})
      this.refresh()
      return {room:roomDescriptor(updated!)}
    }
    case 'groups.stop':return this.driver.stop(id)
    default:throw Error('This action requires a gateway-hosted group.')
   }
 }
 answer(q:Ops['answer'][0]){
   if(!this.isApp(q.sid))throw Error(roomChanged)
   return this.driver.answer(q)
 }
}
