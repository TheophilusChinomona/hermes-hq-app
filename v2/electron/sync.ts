import type {CanonicalProfileRow,CanonicalProfilesResult,ProfilesConfigureResult} from '../vendor/hermes/gateway-contract.generated'
import {isDeepStrictEqual} from 'node:util'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import {questionDigests} from '../src/shared/questionDismissals'
import {SealedFile,type VaultCipher} from './continuity'
import {record,string} from '../src/shared/identity'
import {allowedSetting,libraryKeys,mergeDocument,sameValue,sessionKeys,stringList,syncNames,syncPrefix,
  type SyncAnswer,type SyncData,type SyncName,type SyncRequest,type SyncValue} from '../src/shared/sync'
type Data=Record<string,unknown>
const err='This gateway cannot safely sync these preferences. Local changes are preserved.'
const limit=60000
function jsonTree(value:unknown,depth=0):boolean{
  if(depth>12)return false
  if(value==null||typeof value==='boolean'||typeof value==='string')return true
  if(typeof value==='number')return Number.isFinite(value)
  if(Array.isArray(value))return value.length<=2000 && value.every(v=>jsonTree(v,depth+1))
  if(typeof value!=='object')return false
  return Object.entries(value).every(([k,v])=>!['__proto__','constructor','prototype'].includes(k)&&jsonTree(v,depth+1))
}
// Native settings can contain Date values (Unix seconds). No current desktop
// control owns a Date. Preserve the entire typed preference, including nested
// dates, instead of substituting a number or letting an older local value win.
function containsDate(raw:unknown):boolean{
  const value=record(raw)
  if(Object.keys(value).length!==1)return false
  if(Number.isFinite(value.t))return true
  if(Array.isArray(value.a))return value.a.some(containsDate)
  return !!value.o && Object.values(record(value.o)).some(containsDate)
}
function decode(raw:unknown):unknown{
  const value=record(raw)
  if(Object.keys(value).length!==1)return
  if(typeof value.b==='boolean')return value.b
  if(Number.isFinite(value.n))return value.n
  if(typeof value.s==='string')return value.s
  if(Array.isArray(value.a))return value.a.map(decode)
  if(value.o)return Object.fromEntries(Object.entries(record(value.o)).map(([k,v])=>[k,decode(v)]))
  if(typeof value.d==='string'){
    try{return JSON.parse(Buffer.from(value.d,'base64').toString('utf8'))}
    catch{return}
  }
}
function encode(input:unknown,asData=false):unknown{
  if(input==null)return null
  if(asData)return {d:Buffer.from(JSON.stringify(input)).toString('base64')}
  if(typeof input==='boolean')return {b:input}
  if(typeof input==='number')return {n:input}
  if(typeof input==='string')return {s:input}
  if(Array.isArray(input))return {a:input.map(v=>encode(v))}
  return {o:Object.fromEntries(Object.entries(record(input)).map(([k,v])=>[k,encode(v)]))}
}
const collection=(key:string)=>key==='hqn.head.style'||libraryKeys.has(key)||['hermes.desktop.favorite-models|','hermes.desktop.model-presets|','dispatch.chat.recentModels|'].some(p=>key.startsWith(p))
const providerFields=new Set(['providers','models','hidden','extra'])
export function safePayload(name:SyncName,raw:unknown,wire:boolean):SyncValue {
  if(!jsonTree(raw)||Buffer.byteLength(JSON.stringify(raw)??'')>limit*3)throw Error(err)
  if(name==='hidden'){
    if(!Array.isArray(raw)||raw.some(s=>typeof s!=='string'))throw Error(err)
    return stringList(raw,5000).slice(-400)
  }
  if(!raw || Array.isArray(raw) || typeof raw!=='object')throw Error(err)
  const src=record(raw)
  if(name==='bots'){
    const ids=(key:string)=>stringList(src[key],key==='pinOrder'?64:1000).map(id=>id.replace(/^bot:/,''))
    return {pinOrder:ids('pinOrder'),rowOrder:src.rowOrder==null?null:ids('rowOrder')}
  }
  if(name==='sessions'||name==='providers'){
    const result=Object.fromEntries(Object.entries(src).filter(([k])=>(name==='providers'?providerFields:sessionKeys).has(k)))
    if(name==='sessions' && 'questionDismissals' in result)result.questionDismissals=questionDigests(result.questionDismissals)
    return result
  }
  if(name==='favorites'){
    const out:Data={}
    for(const key of ['tiles','pages']){
      const rows=src[key]
      if(!Array.isArray(rows) || new Set(rows.map(r=>r?.id)).size!==rows.length)throw Error(err)
      if(!wire && rows.some(row=>!string(row?.id)||!string(row?.name)))throw Error(err)
      out[key]=rows.filter(row=>string(row?.id)&&typeof row?.name==='string')
    }
    return out
  }
  const data:Data={}
  for(const [key,entry] of Object.entries(src)){
    if(!(name==='settings'?allowedSetting(key):libraryKeys.has(key)))continue
    if(wire && containsDate(record(entry).v))continue
    const plain=wire?decode(record(entry).v):entry
    if(plain===undefined || plain===null)continue
    if(!jsonTree(plain))throw Error(err)
    if(name==='library'){
      if(!Array.isArray(plain))throw Error(err)
      if(key==='hq.prompts.library'){
        if(plain.some(v=>typeof v?.text!=='string'||typeof v?.title!=='string'||!string(v?.id)||!Number.isFinite(v?.updated)))throw Error(err)
        data[key]=plain.map(v=>({id:v.id.toLowerCase(),text:v.text,title:v.title,updated:v.updated}))
      }else{
        if(plain.some(v=>typeof v?.heard!=='string'||typeof v?.meant!=='string'))throw Error(err)
        data[key]=plain.map(v=>({heard:v.heard,meant:v.meant})).slice(0,200)
      }
    }else data[key]=plain
  }
  return data
}
const factoryDefaults:Record<string,unknown>={
  'hqn.appearance':'system',
  'hq.chat.toolCallStyle':'line',
  'hq.chat.toolCallsAfterReply':'keep',
  'hq.chat.fileChanges':'folded',
  'hq.voice.sendOnRelease':true,
}
export function reconcile(name:SyncName,mine:SyncValue,base:SyncValue|undefined,raw:unknown,now:number) {
  const local=safePayload(name,mine,false)
  const envelope=record(raw),data=record(envelope.data)
  if(raw!=null && (envelope.v!==1||!Number.isFinite(envelope.at)))throw Error(err)
  const theirs=raw!=null?safePayload(name,envelope.data,true):undefined
  let effectiveLocal=local
  if(name==='settings' && raw!=null && base===undefined){
    const copy={...record(local)}
    for(const [k,entry] of Object.entries(data)){
      if(allowedSetting(k) && record(entry).v===null)delete copy[k]
    }
    for(const [k,def] of Object.entries(factoryDefaults)){
      if(!Object.hasOwn(data,k) && sameValue(copy[k],def))delete copy[k]
    }
    if(!Object.hasOwn(data,'hq.chat.showFileChanges') && copy['hq.chat.showFileChanges']===true &&
       (!Object.hasOwn(copy,'hq.chat.fileChanges') || copy['hq.chat.fileChanges']==='folded'))
      delete copy['hq.chat.showFileChanges']
    effectiveLocal=copy
  }
  const merged=mergeDocument(name,base,effectiveLocal,theirs)
  const empty=(v:unknown):boolean=>v==null || (Array.isArray(v)?v.length===0:typeof v==='object' && Object.values(v).every(empty))
  if(sameValue(theirs,merged) || raw==null && empty(merged))return {merged}
  const at=Math.max(now,Number(envelope.at??0)+1)
  let wire:SyncValue
  if(name==='settings'||name==='library'){
    const values=record(merged),existing=record(theirs)
    wire={...data}
    for(const key of new Set([...Object.keys(existing),...Object.keys(values)])){
      if(sameValue(existing[key],values[key]))continue
      const previous=record(data[key])
      if(containsDate(previous.v))continue
      wire[key]={at:Math.max(at,(Number(previous.at)||0)+1),v:encode(values[key],!!record(previous.v).d||collection(key))}
    }
  } else if (Array.isArray(merged)) {
    wire = merged
  } else {
    // Preserve fields we cannot interpret. Recognized keys omitted from the
    // merged document were explicitly removed and must not reappear on read.
    const known = record(theirs)
    const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !Object.hasOwn(known, key)))
    wire = { ...extra, ...merged }
  }
  const update={v:1,at,by:'HQ Bot on Mac',data:wire}
  if(Buffer.byteLength(JSON.stringify(update))>limit)throw Error('A sync record exceeds 60 KB. Changes are saved on this Mac.')
  return {merged,update}
}

type Snapshot={owner:string;base:SyncData}
export class PreferenceSync{
  private storage:SealedFile<Snapshot>
  private running=false
  constructor(root:string,cipher:VaultCipher,private owner:()=>string|undefined,private primary:()=>GatewayClient,
    private connection:()=>string|undefined=owner){
    this.storage=new SealedFile(root,cipher,'sync-baseline')
  }
  async perform(request:SyncRequest):Promise<SyncAnswer>{
    if(this.running)throw Error('A sync is already running.')
    this.running=true
    try{return await this.apply(request)}
    finally{this.running=false}
  }
  clear(){this.storage.clear()}
  private async apply({data}:SyncRequest){
    const owner=this.owner()
    if(!owner)throw Error('Reconnect to the gateway before syncing.')
    const client=this.primary()
    const scope=this.connection()
    const check=()=>{
      if(!scope||scope!==this.connection()||owner!==this.owner()||client!==this.primary())throw Error(err)
    }
    check()
    const before=this.storage.read()
    if(before && before.owner!==owner)throw Error('The gateway identity changed. Review this window before syncing.')
    // Establish protected local storage before attempting a gateway mutation.
    const snapshot=before??{owner,base:{} as SyncData}
    if(!before)this.storage.save(snapshot)
    const result:SyncData={}
    // Reuse the immutable default row only within this pass. A successful
    // mutation or conflict makes even the other category revisions suspect.
    let row:CanonicalProfileRow|undefined
    for(const name of syncNames){
      const mine=data[name]
      if(mine===undefined)continue
      const key=syncPrefix+name
      for(let retry=0;retry<4;retry++){
        if(!row){
          const {profiles}=await client.request<CanonicalProfilesResult>('profiles.list',{include_sessions:false})
          check()
          row=profiles.find(row=>row.name==='default')
          if(!row){
            const defaults=profiles.filter(row=>row.is_default===true)
            if(defaults.length===1 && defaults[0].name?.trim())row=defaults[0]
          }
        }
        if(!row?.ui_meta_revisions)throw Error(err)
        const current=row.ui_meta?.[key]
        const {merged,update}=reconcile(name,mine,snapshot.base[name],current,Date.now())
        if(update){
          const rev=row.ui_meta_revisions[key]??0
          if(!Number.isSafeInteger(rev)||rev<0)throw Error(err)
          const reply=await client.request<ProfilesConfigureResult>('profiles.configure',{
            name:row.name,ui_meta:{[key]:update},ui_meta_expected_revisions:{[key]:rev}
          })
          check()
          row=undefined
          if(reply.applied?.ui_meta_conflicts && Object.hasOwn(reply.applied.ui_meta_conflicts,key))continue
          if(reply.applied?.ui_meta!==true)throw Error(err)
        }
        result[name]=merged
        break
      }
      if(!result[name])throw Error('Another client kept editing these preferences. Try again shortly.')
    }
    const base={...snapshot.base,...result}
    if(!isDeepStrictEqual(snapshot.base,base))this.storage.save({owner,base})
    return {data:result,at:Date.now()}
  }
}
