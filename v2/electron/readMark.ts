import {randomUUID} from 'node:crypto'
import type {Ops} from '../src/shared/types'
import {millis} from '../src/shared/identity'
import type {GatewayHttp} from './gatewayHttp'

export async function gatewayReadMark(service:GatewayHttp,{profile,sid,intent}:Ops['readMark'][0],
 main:()=>Promise<string|undefined>):Promise<Ops['readMark'][1]>{
 if(!sid||sid.length>200||/[\\/\u0000-\u001f]/.test(sid)||sid==='.'||sid==='..'||
    intent&&(typeof intent.unread!=='boolean'||!Number.isFinite(intent.through)||intent.through<0))
   throw Error('Choose a saved Bot conversation.')
 const path='/api/sessions/'+encodeURIComponent(sid)
 const info=await service({profile,path,includeDefaultProfile:true})
 if((info.id??info.session_id)!==sid||info.profile!==profile||info.archived||info.hidden||
    info.profile_name && info.profile_name!==profile)throw Error('The Bot chat changed. Refresh and try again.')
 const activity=millis(info.last_active??info.last_active_at)
 if(!Object.hasOwn(info,'last_read_at'))return {activity,unsupported:true}
 const watermark=info.last_read_at==null?-1:millis(info.last_read_at)
 if(!intent)return {watermark,activity}
 // A newer reply must survive a delayed read. Guard against a second write
 // between checking activity and submitting the mark with the row's own CAS.
 if(!intent.unread && (!activity||activity>intent.through+1))return {watermark,activity,moved:true}
 if(intent.unread?watermark===0:watermark>0&&watermark>=activity)return {watermark,activity}
 const revision=info.runtime_revision,generation=info.runtime_generation
 if(!Number.isSafeInteger(revision)||!Number.isSafeInteger(generation))return {watermark,activity,unsupported:true}
 if(await main()!==sid)throw Error('Choose the Bot’s current conversation.')
 const result=await service({profile,path,method:'PATCH',includeDefaultProfile:true,body:{
   profile,request_id:randomUUID(),expected_revision:revision,expected_generation:generation,unread:intent.unread,
 }})
 if(result.ok===false||result.session_id&&result.session_id!==sid)throw Error('The gateway did not confirm this change.')
 return {watermark:intent.unread?0:activity,activity}
}
