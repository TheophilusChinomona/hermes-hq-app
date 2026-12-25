import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { CanonicalSnapshot,SessionMutateResult } from '../vendor/hermes/gateway-contract.generated'
import { approvalMode,type ControlResult,type ModelChange,type ChatControls } from '../src/shared/modelPreferences'
import { record,string } from '../src/shared/identity'
import { randomUUID } from 'node:crypto'

export async function readControls(client:Pick<GatewayClient,'request'>,sid:string):Promise<ChatControls>{
  const read=(key:string)=>client.request<Record<string,unknown>>('config.get',{key,session_id:sid}).catch(()=>({} as Record<string,unknown>))
  const [approval,access,tier]=await Promise.all([read('approvals.mode'),read('yolo'),read('service_tier')])
  const tiers=Array.isArray(tier.options)?tier.options:[]
  return {mode:approvalMode(approval.value),
    fullAccess:access.scope==='session'&&['1','0'].includes(string(access.value))?access.value==='1':undefined,
    canFast:tiers.includes('fast')&&tiers.includes('normal'),
    fast:['fast','priority','ultrafast','normal',''].includes(string(tier.value))&&typeof tier.value==='string'
      ?['fast','priority','ultrafast'].includes(tier.value):undefined}
}

const valid=(s:unknown)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=512&&!/[\u0000-\u001F]/.test(s)
// The refusal names where the chat is now. A choice is harmless to send again there, once.
function movedTo(error:unknown,generation:number):[number,number]|undefined{
  const {data,message}=record(error)
  const now=record(data)
  if(!['revision_conflict','stale_generation'].includes(string(now.reason)||string(message)))return
  if(typeof now.revision!=='number'||!Number.isSafeInteger(now.revision))return
  return [now.revision,typeof now.execution_generation==='number'?now.execution_generation:generation]
}
export const busySwitch=(error:unknown)=>{
  const text=error instanceof Error?error.message:String(error)
  return /session busy/i.test(text)&&/switching models/i.test(text)
}
const changed='The chat or its settings changed. Reopen the controls and review them.'
export async function changeModel(client:Pick<GatewayClient,'request'>,snap:CanonicalSnapshot,q:ModelChange):Promise<ControlResult>{
  const {sid,profile,action}=q
  // A choice made while a reply runs is for the next one. The chat keeps moving under it, so only its identity is fixed.
  const waiting=q.waiting===true
  if(!sid||snap.session_id!==sid||(snap.info.profile_name&&snap.info.profile_name!==profile)||snap.info.archived||
    !waiting&&(snap.revision!==q.revision||snap.execution_generation!==q.generation||snap.running||
    snap.pending?.length||snap.prompts?.length||snap.open_requests?.length))
    throw Error(changed)
  if(action==='model'||action==='reset'){
    if(snap.info.desktop_protocol!=='hermes-gateway-v1')throw Error('This Hermes does not support saving a model in this chat.')
    const payload:Record<string,string>={model:'reset'}
    if(action==='model'){
      if(!valid(q.provider)||!valid(q.model)||q.model.toLowerCase()==='reset')throw Error('Choose an available model.')
      payload.model=q.model
      payload.provider=q.provider
      if(q.effort){
        if(!['none','minimal','low','medium','high','xhigh','max','ultra','persistent'].includes(q.effort))throw Error('Choose an available reasoning effort.')
        payload.reasoning=q.effort
      }
      if(q.confirm){
        if(!/^[a-f0-9]{64}$/.test(q.confirm))throw Error(changed)
        payload.confirm=q.confirm
      }
    }
    const write=(revision:number,generation:number)=>client.request<SessionMutateResult>('session.mutate',{request_id:randomUUID(),
      session_id:sid,operation:'model',expected_generation:generation,expected_revision:revision,payload},60000)
    let result:SessionMutateResult
    try{
      result=await(waiting?write(snap.revision,snap.execution_generation).catch(error=>{
        const moved=movedTo(error,snap.execution_generation)
        if(!moved)throw error
        return write(...moved)
      }):write(q.revision,q.generation))
    }catch(error){
      // A gateway from before deferred switches refuses one while it works. The next message carries the choice instead.
      if(waiting&&action==='model'&&busySwitch(error))return {deferred:true,carry:true,model:q.model,provider:q.provider}
      throw error
    }
    if(result.session_id!==sid||result.operation!=='model')throw Error(changed)
    if(result.confirm_required||result.status==='confirmation_required'){
      if(!/^[a-f0-9]{64}$/.test(string(result.confirm)))throw Error('Hermes requested confirmation without a valid review. Reopen the picker.')
      return {warning:string(result.confirm_message)||'Hermes requires confirmation for this model.',token:string(result.confirm)}
    }
    if(['error','rejected','failed','invalid'].includes(string(result.status))||(!result.model&&!result.revision&&result.status!=='ok'&&result.status!=='deferred'))throw Error(string(result.note)||'Hermes could not apply this model.')
    return {model:string(result.model)||undefined,provider:string(result.provider)||undefined,...(result.status==='deferred'&&{deferred:true})}
  }
  // Never send a free-form config key or a profile-wide fallback for a chat setting.
  const current=await readControls(client,sid)
  let key:string,value:string
  if(action==='approvals'){
    if(!q.reviewed||!approvalMode(q.mode)||!current.mode||current.mode!==q.expected)throw Error(changed)
    key='approvals.mode';value=q.mode
  }else if(action==='access'){
    if(typeof q.on!=='boolean'||current.fullAccess===undefined||current.fullAccess!==q.expected||(q.on&&!q.reviewed))throw Error(changed)
    key='yolo';value=q.on?'1':'0'
  }else if(action==='fast'){
    if(typeof q.on!=='boolean'||!current.canFast||current.fast===undefined||current.fast!==q.expected)throw Error(changed)
    key='service_tier';value=q.on?'fast':'normal'
  }else throw Error('Unsupported setting.')
  const result=record(await client.request('config.set',{session_id:sid,key,value}))
  if(result.key!==key||(key!=='approvals.mode'&&result.scope!=='session')||
      (result.value!==value&&!(key==='service_tier'&&value==='fast'&&result.value==='priority')))
    throw Error('Hermes did not confirm this setting. Reopen the controls to check the current value.')
  return {controls:{...current,...(action==='approvals'?{mode:q.mode}:action==='access'?{fullAccess:q.on}:{fast:q.on})}}
}
