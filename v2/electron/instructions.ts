import {createHash} from 'node:crypto'
import type {Ops} from '../src/shared/types'
import {SealedFile,type VaultCipher} from './continuity'
type Draft={original:string;text:string}
type Entry=Draft&{profile:string;owner:string}
export class InstructionJournal{
 private file:SealedFile<Entry[]>
 constructor(root:string,storage:VaultCipher,private home:(profile:string)=>string|undefined){
   this.file=new SealedFile(root,storage,'instruction-drafts')
 }
 forget(profile:string){
   const rows=this.file.read()??[],next=rows.filter(r=>r.profile!==profile)
   if(rows.length===next.length)return
   if(next.length)this.file.save(next)
   else this.file.clear()
 }
 perform(q:Ops['instructions'][0]):Draft|undefined{
   const profile=q.profile,home=this.home(profile)
   if(!home)throw Error('Connect to the owner of this draft first.')
   const owner=createHash('sha256').update(JSON.stringify([home,profile])).digest('hex')
   const rows=this.file.read()??[]
   const current=rows.find(r=>r.owner===owner)
   if(q.action==='read')return current?{original:current.original,text:current.text}:undefined
   const next=rows.filter(row=>row.owner!==owner)
   if(q.action==='remember'){
     const {original,text}=q.draft
     if(typeof text!=='string'||typeof original!=='string'||original.length+text.length>2_000_000)throw Error('This draft is too large for local recovery.')
     if(text!==original)next.push({profile,owner,original,text})
   }
   if(next.length)this.file.save(next)
   else if(current)this.file.clear()
 }
}
