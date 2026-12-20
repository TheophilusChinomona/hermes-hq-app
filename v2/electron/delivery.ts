import type { GroupsLogResult, GroupsStateResult, PromptReceiptResult, StoredTranscriptRow } from '../vendor/hermes/gateway-contract.generated'
import { readTranscriptPage } from './transcriptPage'
import { millis,record,string } from '../src/shared/identity'
import type { DeliveryReview } from '../src/shared/types'
import type { AppGroups } from './appGroups'
import type { Hermes } from './gateway'
import { type Recovery, type SendEvidence, sendDigest } from './recovery'

/** A receipt belongs to the exact admission on the original gateway and chat.
 * A cancelled request is not evidence that the Bot processed the message. */
export function acknowledged(entry:SendEvidence,receipt:PromptReceiptResult){
  return !!entry.admission && receipt?.admission_id===entry.admission &&
    receipt.ref?.session_id===entry.sid &&
    (receipt.status==='queued'||receipt.status==='started'||(receipt.status==='terminal' &&
      !['cancelled','canceled','rejected','expired','superseded','replaced'].includes(receipt.outcome??'')))
}

// The same short message may occur many times. Ignore copied rows from
// compaction and never retire two recovery entries based on a single echo.
export function delivered(entries:SendEvidence[],rows:StoredTranscriptRow[]){
  const accepted=new Set<string>()
  const candidates=new Map<number,SendEvidence[]>()
  for(const row of rows){
    const at=millis(row.timestamp)
    const n=row.row_id
    if(row.role!=='user'||row.display_kind==='hidden'||row.display_kind==='internal'||
      row.row_kind==='compaction'||row.truncated||row.archived||record(row.display_metadata).model_only||
      !Number.isSafeInteger(n)||n==null||n<=0)continue
    const input=string(row.input_id)
    const admission=string(row.admission_id)
    const body=string(row.text)||string(row.content)
    const digest=body&&sendDigest(body)
    for(const entry of entries){
      if(input||admission&&entry.admission){
        if(input?input===entry.id:admission===entry.admission)accepted.add(entry.id)
        continue
      }
      if(!digest||!at||n<=(entry.after??0))continue
      // Compare gateway times when possible. Older recovery entries only have the device clock.
      if(entry.afterAt!==undefined ? at<=entry.afterAt : at<entry.time-(entry.after===undefined?0:60000))continue
      // Older journals don't have an exact digest for files or private cards.
      if(!entry.submitted&&(entry.cardSource||entry.files.length))continue
      if(digest!==(entry.submitted??sendDigest(entry.text)))continue
      candidates.set(n,[...candidates.get(n)??[],entry])
    }
  }
  for(const possible of candidates.values())if(possible.length===1)accepted.add(possible[0].id)
  return accepted
}

export class Delivery{
  constructor(private journal:Recovery,private hermes:Pick<Hermes,'client'>,private rooms:Pick<AppGroups,'rpc'>){}
  private async matches(profile:string,sid:string,entries:SendEvidence[],manual:boolean){
    const result=new Set<string>()
    if(profile.startsWith('room:')){
      if(profile!=='room:'+sid)throw Error('Choose the original group.')
      const state=await this.rooms.rpc('default','groups.state',{room_id:sid}) as GroupsStateResult
      if(state.room?.room_id!==sid||state.room.disbanded_at)throw Error('This group is no longer available.')
      let until=state.room.latest_seq??0
      for(let i=0;i<(manual?10:1);i++){
        const since_seq=Math.max(0,until-180)
        const log=await this.rooms.rpc('default','groups.log',{room_id:sid,since_seq,limit:180}) as GroupsLogResult
        for(const e of log.events){
          if((!e.room_id||e.room_id===sid)&&e.actor?.kind==='user'&&['message.user','message'].includes(e.kind)&&
            entries.some(r=>r.id===e.event_id))result.add(e.event_id)
        }
        if(!since_seq||result.size===entries.length)break
        until=since_seq
      }
      return result
    }
    const client=this.hermes.client(profile)
    for(const item of entries){
      if(!item.admission)continue
      try{
        const ack=await client.request<PromptReceiptResult>('prompt.receipt',{session_id:sid,admission_id:item.admission})
        if(acknowledged(item,ack))result.add(item.id)
      }catch{/* An expired receipt can still have a stored turn. */}
    }
    if(result.size===entries.length)return result
    const cursors=new Set<string>()
    let cursor:string|undefined
    // A long reply can push the original prompt off the first page before
    // reconnect. Use the same bounded search as Check delivery, stopping at
    // the rows already visible when the outstanding messages were sent.
    for(let i=0;i<10;i++){
      const history=await readTranscriptPage(client,sid,90,cursor)
      if(history.session_id&&history.session_id!==sid)throw Error('The returned conversation changed. Check the original chat.')
      if(history.reset||history.available===false)break
      for(const id of delivered(entries,history.rows))result.add(id)
      if(!history.next_cursor||result.size===entries.length||cursors.has(history.next_cursor))break
      if (!manual) {
        const oldest = history.rows.reduce((min, { row_id }) =>
          row_id != null && row_id > 0 ? Math.min(min, row_id) : min, Infinity)
        if (entries.every(e => result.has(e.id) || (e.after !== undefined && oldest <= e.after))) break
      }
      cursor=history.next_cursor
      cursors.add(cursor)
    }
    if(this.hermes.client(profile)!==client) throw Error('The connection changed. Check delivery again.')
    return result
  }
  async review(profile:string,sid:string,only?:string):Promise<DeliveryReview>{
    const review:DeliveryReview={accepted:[],waiting:[]}
    if(!sid)return review
    const entries=this.journal.evidence(profile,sid)
    if(!entries.length)return review
    const matched=await this.matches(profile,sid,entries,!!only).catch((error)=>{
      if(only)throw error
      return new Set<string>()
    })
    const now=this.journal.evidence(profile,sid)
    for(const entry of entries){
      const {id,time,admission,cardSource}=entry
      if(only&&id!==only)continue
      if(!now.some(item=>item.id===id&&item.time===time&&item.admission===admission&&item.submitted===entry.submitted))continue
      if(matched.has(id)){
        this.journal.dismiss(id,profile)
        review.accepted.push(id)
      }else if(!cardSource&&!only){
        const payload=await this.journal.draft(profile,id)
        review.waiting.push({payload,time,admission})
      }
    }
    return review
  }
  async check(profile:string,id:string):Promise<'accepted'|'unconfirmed'> {
    const item=this.journal.list().find(row=>row.profile===profile&&row.id===id)
    if(!item?.sid)return 'unconfirmed'
    const result=await this.review(profile,item.sid,id)
    return result.accepted.includes(id)?'accepted':'unconfirmed'
  }
}
