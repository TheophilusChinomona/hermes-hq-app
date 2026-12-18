import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { draftKeyOK, labelOnly, shelfCopy, type DraftIndex, type DraftRef, type Shelf } from '../src/shared/continuity'
import type { Files, FileGrant } from './files'
import { maxChatFiles } from '../src/shared/attachmentLimit'

export type VaultCipher = {
  isEncryptionAvailable():boolean
  getSelectedStorageBackend?():string
  encryptString(plain:string):Buffer
  decryptString(sealed:Buffer):string
}
export class SealedFile<T> {
  private readonly path:string
  constructor(private root:string,private cipher:VaultCipher,name:string) {
    this.path=join(root,name+'.bin')
  }
  private unlocked(){
    if (!this.cipher.isEncryptionAvailable() || this.cipher.getSelectedStorageBackend?.()==='basic_text')
      throw Error('Unlock secure storage to save offline data.')
  }
  read():T|undefined {
    if (!existsSync(this.path)) return
    this.unlocked()
    try {
      if (statSync(this.path).size>16*1024*1024) throw Error()
      return JSON.parse(this.cipher.decryptString(readFileSync(this.path)))
    } catch {throw Error('Could not open the encrypted offline copy. Unlock secure storage and try again.')}
  }
  save(next:T) {
    this.unlocked()
    const temp=this.path+'.'+randomUUID()
    try {
      const bytes=this.cipher.encryptString(JSON.stringify(next))
      if (bytes.length>16*1024*1024) throw Error()
      mkdirSync(this.root,{recursive:true,mode:0o700})
      writeFileSync(temp,bytes,{flag:'wx',mode:0o600})
      renameSync(temp,this.path)
    } catch {
      rmSync(temp,{force:true})
      throw Error('Could not replace the encrypted offline copy.')
    }
  }
  clear(){rmSync(this.path,{force:true})}
}
import {uniqueLinks} from '../src/shared/draftLinks'
type SavedDraft = DraftRef & {owner:string; files: FileGrant[];links?:string[]}
export class Continuity {
  private history:SealedFile<Shelf>
  private drafts:SealedFile<SavedDraft[]>
  constructor(root:string, cipher:VaultCipher,private files:Files,private home:(profile:string)=>string|undefined) {
    this.history=new SealedFile(root,cipher,'recent-chats')
    this.drafts=new SealedFile(root,cipher,'draft-attachments')
  }
  recent():Shelf|undefined {
    const data=this.history.read()
    if (data) return shelfCopy(data)
  }
  keep(data:Shelf){
    const copy = shelfCopy(data)
    if (copy.bots.length) this.history.save(copy)
  }
  clear(){this.history.clear()}
  forget(profile:string){
    const saved=this.history.read()
    if(saved){
      const chats=saved.chats.filter(c=>c.profile!==profile)
      this.history.save({bots:saved.bots.filter(b=>b.id!==profile),chats,selected:chats.find(c=>c.key===saved.selected)?.key??chats[0]?.key??''})
    }
    const attachments=this.drafts.read()
    if(attachments)this.drafts.save(attachments.filter(row=>row.profile!==profile))
  }
  private owner({profile,key}:DraftRef) {
    if (!draftKeyOK(key,profile)) throw Error('Choose a valid chat.')
    const root=this.home(profile.startsWith('room:')?'default':profile)
    if (!root) return
    return createHash('sha256').update(JSON.stringify([root,profile,key])).digest('hex')
  }
  index():DraftIndex[] {
    return (this.drafts.read()??[]).filter(row=>this.owner(row)===row.owner)
      .map(({profile,key,files,links})=>({profile,key,labels:files.map(g=>labelOnly(g.file)),...(links?.length ? {links:uniqueLinks(links)}:{})}))
  }
  remember(ref:DraftRef & {ids:string[];links?:string[]}) {
    const links=uniqueLinks(ref.links??[])
    const {key,profile,ids}=ref
    const owner=this.owner(ref)
    if (!owner || !Array.isArray(ids) || ids.length>maxChatFiles) throw Error('Connect the owning Bot before saving attachments.')
    const existing=this.drafts.read()??[]
    const before=existing.find(d=>d.owner===owner)
    const next=existing.filter(d=>d.owner!==owner)
    const files=ids.map(id=>{
      const prior=before?.files.find(g=>g.file.id===id)
      return prior ?? this.files.draftGrant(id)
    })
    if (files.length || links.length) next.unshift({key,profile,owner,files,links})
    if (next.length) this.drafts.save(next)
    else this.drafts.clear()
  }
  async restore(ref:DraftRef) {
    const owner=this.owner(ref)
    const draft=(this.drafts.read()??[]).find(d=>d.owner===owner)
    if (!owner || !draft) return []
    return Promise.all(draft.files.map(grant=>this.files.recover(grant)))
  }
}
