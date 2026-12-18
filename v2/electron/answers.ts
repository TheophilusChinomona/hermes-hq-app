import { createHash } from 'node:crypto'
import { SealedFile,type VaultCipher } from './continuity'
import type { Hermes } from './gateway'
import { insertReceipt, outcome } from '../src/shared/questions'
import { cardsFor, questionCallSources, reviewDetails } from '../src/shared/chatCards'
import type { Message,Ops } from '../src/shared/types'

type Stored={owner:string;receipt:Message;anchor?:string}
function dismissalKey(owner: string, source: string, review: string) {
  return createHash('sha256').update(JSON.stringify([owner, source, review])).digest('hex')
}
/** The answer goes straight to its live owner. Logging a local receipt is
 * best-effort and must never turn a positive acknowledgement into a retry. */
export class AnswerBook {
  private file:SealedFile<Stored[]>
  private dismissals: SealedFile<string[]>
  private memory:Stored[]=[]
  private confirmed=new Set<string>()
  constructor(root:string,cipher:VaultCipher,private home:(profile:string)=>string|undefined,private hermes:Pick<Hermes,'answer'>){
    this.file=new SealedFile(root,cipher,'question-receipts')
    this.dismissals = new SealedFile(root, cipher, 'dismissed-questions')
  }
  private owner(profile:string,sid:string){
    const home=this.home(profile)
    return home?createHash('sha256').update(JSON.stringify([profile,home,sid])).digest('hex'):undefined
  }
  private entries(){
    try{
      const saved=this.file.read()??[]
      for(const row of this.memory)if(!saved.some(r=>r.owner===row.owner&&r.receipt.id===row.receipt.id))saved.push(row)
      return saved
    }catch{return this.memory}
  }
  // Finished tools have no live waiter. Remember only a fingerprint of this
  // occurrence, so an identical question asked later still gets its own card.
  dismissCard({ profile, sid, source, review }: Ops['dismissQuestionCard'][0]) {
    const owner = this.owner(profile, sid)
    if (!owner || !sid || !source || !review) throw Error('Reopen the original question first.')
    const key = dismissalKey(owner, source, review)
    const saved = this.dismissals.read() ?? []
    this.dismissals.save([key, ...saved.filter(k => k !== key)].slice(0, 500))
  }
  async answer(a:Ops['answer'][0]):Promise<Ops['answer'][1]> {
    const owner=this.owner(a.profile,a.sid)
    const claim=JSON.stringify([owner,a.profile,a.sid,a.generation,a.id,a.type,a.frame])
    if(this.confirmed.has(claim))throw Error('This request was already answered.')
    const result=await this.hermes.answer(a)
    if(result.remaining?.length)return {remaining:result.remaining}
    this.confirmed.add(claim)
    if(this.confirmed.size>1024)this.confirmed.delete(this.confirmed.values().next().value!)
    const receipt=outcome(result.question,a)
    if(receipt&&owner){
      const anchor=typeof a.anchor==='string'?a.anchor.slice(0,512):undefined
      const rows=[{owner,receipt,anchor},...this.entries().filter(r=>r.owner!==owner||r.receipt.id!==receipt.id)].slice(0,500)
      this.memory=rows
      try{this.file.save(rows)}catch{/* keep in memory */}
    }
    return {receipt}
  }
  rows(profile:string,sid:string,rows:Message[],hasEarlier:boolean) {
    const owner=this.owner(profile,sid)
    if(!owner)return rows
    let dismissed: Set<string>
    try { dismissed = new Set(this.dismissals.read()) }
    catch { dismissed = new Set() }
    if (dismissed.size) {
      const calls = questionCallSources(rows)
      rows = rows.map(row => {
        if (row.role !== 'tool' || (row.name !== 'ask_to_act' && row.name !== 'clarify')) return row
        const [card] = cardsFor(row)
        if (!card || card.readOnly) return row
        const review = reviewDetails(card)
        const call = calls.get(row)
        if (dismissed.has(dismissalKey(owner, row.id, review)) ||
            (call && dismissed.has(dismissalKey(owner, call, review)))) return { ...row, questionDismissed: true }
        return row
      })
    }
    for(const item of this.entries().filter(r=>r.owner===owner).reverse()){
      if(hasEarlier && item.receipt.time<(rows[0]?.time??0)&&!rows.some(m=>m.id===item.anchor))continue
      rows=insertReceipt(rows,item.receipt,item.anchor)
    }
    return rows
  }
  clear(){this.memory=[];this.file.clear();this.dismissals.clear()}
}
