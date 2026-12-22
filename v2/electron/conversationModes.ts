import {autoTag as tag, desktopGuide as guide, decisionGuidance} from '../src/shared/userText'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import type {CanonicalCorrectionAck,CanonicalSnapshot} from '../vendor/hermes/gateway-contract.generated'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {Outgoing,Receipt} from '../src/shared/types'
import {conversationText} from '../src/shared/busyMode'
import {record} from '../src/shared/identity'

// A correction has no idempotency key. Only a definite refusal can safely fall
// through to another method. Never infer a failed delivery from a lost ACK.
export async function correctReply(client:GatewayClient,sid:string,text:string,generation:number,same:()=>boolean):Promise<Receipt|undefined>{
 const uncertain:Receipt={sid,status:'unknown',run:''}
 const params={session_id:sid,text,execution_generation:generation}
 for(const method of ['session.redirect','session.steer'] as const){
   if(!same())return uncertain
   let ack:CanonicalCorrectionAck
   try{
     ack=await client.request<CanonicalCorrectionAck>(method,params,20000)
   }catch(e){
     const code=record(e).code
     if(code===-32601&&same())return undefined
     return uncertain
   }
   if(!same()||!ack||ack.execution_generation!==generation||ack.text!==text)return uncertain
   const ref=record(record(ack).ref)
   if(ref.session_id!==undefined&&ref.session_id!==sid)return uncertain
   if(ack.status==='redirected'||ack.status==='queued'){
     if(ack.delivered===false)return uncertain
     return {sid,generation,run:'',status:ack.status==='queued'&&method==='session.redirect'?'scheduled':'steered'}
   }
   if(ack.status!=='rejected'||ack.delivered!==false)return uncertain
 }
 return undefined
}

// Hermes checks visible assistant prose since the last work tool before it
// accepts clarify. Text inside the tool arguments cannot satisfy that check.
// A short model-only note for ordinary Steer and Queue messages. It does
// not opt the chat into Auto's background delivery policy.
export function questionGuidance(input: Outgoing) {
  if (!input.mode || input.command || input.voice || input.cardSource || input.files.length ||
      input.threadNote || input.seedThread || input.roomThread || !conversationText(input.text)) return
  const text = input.text + '\n\n(Hermes HQ: ' + decisionGuidance + ')'
  if (Buffer.byteLength(text) <= 1_000_000) return text
}

type Session={profile:string;scope?:string}
const key=(profile:string,sid:string,id?:string)=>JSON.stringify([profile,sid,id])
export class ConversationModes {
 private sessions=new Map<string,Session>()
 private seen=new Set<string>()
 private receipts=new Set<string>()
 private waiting=new Map<string,string>()
 private starts=new Set<string>()
 constructor(private root?:string,private owner:(profile:string)=>string|undefined=profile=>profile){
   if(root)try{
     const values:unknown=JSON.parse(readFileSync(join(root,'auto-chats.json'),'utf8'))
     if(Array.isArray(values))this.seen=new Set(values.slice(-512).filter(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))
   }catch{/* First use and corrupt preferences both need full guidance. */}
   if(root)try{
     const values:unknown=JSON.parse(readFileSync(join(root,'auto-receipts.json'),'utf8'))
     if(Array.isArray(values))this.receipts=new Set(values.slice(-128).filter(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))
   }catch{/* An unknown receipt leaves the original text visible. */}
 }
 private receipt(profile:string,sid:string,id:string,text:string){
   const owner=this.owner(profile)
   if(owner&&id&&text.startsWith(tag))return createHash('sha256').update(JSON.stringify([owner,profile,sid,id,text])).digest('hex')
 }
 matches(profile:string,sid:string,id:string,text:string){
   const digest=this.receipt(profile,sid,id,text)
   return !!digest&&this.receipts.has(digest)
 }
 remember(profile:string,sid:string,id:string,text:string){
   const digest=this.receipt(profile,sid,id,text)
   if(!digest||this.receipts.has(digest))return
   this.receipts.add(digest)
   if(this.receipts.size>128)this.receipts.delete(this.receipts.values().next().value!)
   if(!this.root)return
   try{
     mkdirSync(this.root,{recursive:true,mode:0o700})
     const path=join(this.root,'auto-receipts.json')
     writeFileSync(path+'.tmp',JSON.stringify([...this.receipts]),{mode:0o600})
     renameSync(path+'.tmp',path)
   }catch{/* Keep the in-memory receipt when storage is unavailable. */}
 }
 detach(profile?:string){
   for(const [id,s] of this.sessions)if(!profile||s.profile===profile)this.sessions.delete(id)
   for(const list of [this.starts,this.waiting])for(const id of list.keys())if(!profile||JSON.parse(id)[0]===profile)list.delete(id)
 }
 attach(profile:string,snapshot:CanonicalSnapshot){
   const {session_id:sid,stored_session_id:stored,info,pending,queue_held}=snapshot
   const id=key(profile,sid)
   this.sessions.delete(id)
   if(!sid||info?.desktop_protocol!=='hermes-gateway-v1'||info.profile_name&&info.profile_name!==profile)return
   const owner=this.owner(profile)
   const scope=stored&&owner&&typeof queue_held==='boolean'?
     createHash('sha256').update(JSON.stringify([owner,profile,stored,'clarify-v2'])).digest('hex'):undefined
   this.sessions.set(id,{profile,scope})
   for(const entry of pending??[])if(entry.status==='started'&&entry.admission_id)this.started(profile,sid,entry.admission_id)
 }
 supported(profile:string,sid:string){return this.sessions.has(key(profile,sid))}
 supportsAuto(profile:string,sid:string){return !!this.sessions.get(key(profile,sid))?.scope}
 eligible(profile:string,sid:string,payload:Outgoing){
   return (payload.mode==='auto'||payload.mode==='steer')&&!!this.sessions.get(key(profile,sid))&&
     !payload.command&&!payload.files.length&&!payload.cardSource&&!payload.voice&&!payload.threadNote&&
     !payload.seedThread&&!payload.roomThread&&conversationText(payload.text)
 }
 prompt(profile:string,sid:string,text:string){
   const scope=this.sessions.get(key(profile,sid))?.scope
   if(!scope||!conversationText(text))return
   const api=(this.seen.has(scope)?tag:guide)+'\n\n'+text
   if(Buffer.byteLength(api)<=1000000)return {text:api,scope}
 }
 private confirm(scope:string){
   if(this.seen.has(scope))return
   this.seen.add(scope)
   if(this.seen.size>512)this.seen.delete(this.seen.values().next().value!)
   if(!this.root)return
   try{
     mkdirSync(this.root,{recursive:true,mode:0o700})
     const path=join(this.root,'auto-chats.json')
     writeFileSync(path+'.tmp',JSON.stringify([...this.seen]),{mode:0o600})
     renameSync(path+'.tmp',path)
   }catch{/* A new launch may repeat the guidance, never a prompt. */}
 }
 submitted(profile:string,sid:string,scope:string,status:string,admission:string){
   if(this.seen.has(scope)||this.sessions.get(key(profile,sid))?.scope!==scope)return
   if(status==='started')return this.confirm(scope)
   if(status!=='queued'||!admission)return
   const id=key(profile,sid,admission)
   if(this.starts.delete(id))return this.confirm(scope)
   this.waiting.set(id,scope)
   if(this.waiting.size>32)this.waiting.delete(this.waiting.keys().next().value!)
 }
 started(profile:string,sid:string,admission:string){
   const id=key(profile,sid,admission)
   const scope=this.waiting.get(id)
   if(scope&&this.sessions.get(key(profile,sid))?.scope===scope){
     this.waiting.delete(id)
     this.confirm(scope)
   }else{
     this.starts.add(id)
     if(this.starts.size>32)this.starts.delete(this.starts.keys().next().value!)
   }
 }
}
