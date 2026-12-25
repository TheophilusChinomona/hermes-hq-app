import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { draftKeyOK, labelOnly, shelfCopy, type DraftIndex, type DraftRef, type Shelf } from '../src/shared/continuity'
import type { Files, FileGrant } from './files'
import { AttachmentQueue } from '../src/shared/attachmentQueue'
import type { Attachment, Ops } from '../src/shared/types'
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
  assertUnlocked(){
    if (!this.cipher.isEncryptionAvailable() || this.cipher.getSelectedStorageBackend?.()==='basic_text')
      throw Error('Unlock secure storage to save offline data.')
  }
  read():T|undefined {
    if (!existsSync(this.path)) return
    this.assertUnlocked()
    try {
      if (statSync(this.path).size>16*1024*1024) throw Error()
      return JSON.parse(this.cipher.decryptString(readFileSync(this.path)))
    } catch {throw Error('Could not open the encrypted offline copy. Unlock secure storage and try again.')}
  }
  save(next:T) {
    this.assertUnlocked()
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
  private recovery = new AttachmentQueue(3)
  private restoring?: { generation: string; account: string; rows: Map<string, SavedDraft>; expiry: NodeJS.Timeout }
  constructor(
    root: string,
    cipher: VaultCipher,
    private files: Files,
    private home: (profile: string) => string | undefined,
    private account: () => string = () => root,
  ) {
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
    for (const [owner, row] of this.restoring?.rows ?? [])
      if (row.profile === profile) this.restoring?.rows.delete(owner)
    const saved=this.history.read()
    if(saved){
      const chats=saved.chats.filter(c=>c.profile!==profile)
      this.history.save({bots:saved.bots.filter(b=>b.id!==profile),chats,selected:chats.find(c=>c.key===saved.selected)?.key??chats[0]?.key??''})
    }
    const attachments=this.drafts.read()
    if(attachments)this.drafts.save(attachments.filter(row=>row.profile!==profile))
  }
  /** The files of every saved draft, and which of them belong to a Bot that is here now. */
  draftFiles(){
    const rows=this.drafts.read()??[]
    return rows.flatMap(row=>row.files.map(({file,fingerprint})=>({id:file.id,profile:row.profile,name:file.name,fingerprint,
      bytes:file.bytes,here:draftKeyOK(row.key,row.profile)&&this.owner(row)===row.owner})))
  }
  private owner({profile,key}:DraftRef) {
    if (!draftKeyOK(key,profile)) throw Error('Choose a valid chat.')
    const root=this.home(profile.startsWith('room:')?'default':profile)
    if (!root) return
    return createHash('sha256').update(JSON.stringify([root,profile,key])).digest('hex')
  }
  endRestore() {
    clearTimeout(this.restoring?.expiry)
    this.restoring?.rows.clear()
    this.restoring = undefined
  }
  index(generation?: string): DraftIndex[] {
    if (generation !== undefined) {
      if (typeof generation !== 'string' || !generation || generation.length > 128) throw Error('Invalid restore.')
      this.endRestore()
    }
    const rows = new Map<string, SavedDraft>()
    const index: DraftIndex[] = []
    for (const row of this.drafts.read() ?? []) {
      const { profile, key, owner, files, links } = row
      if (!owner || this.owner(row) !== owner || rows.has(owner)) continue
      if (!Array.isArray(files) || files.length > maxChatFiles ||
          files.some(g => !g?.file?.id || typeof g.fingerprint !== 'string'))
        throw Error('Could not read the encrypted attachments.')
      rows.set(owner, row)
      index.push({ profile, key, labels: files.map(g => labelOnly(g.file)),
        ...(links?.length ? { links: uniqueLinks(links) } : {}) })
    }
    // Ordinary label lookups never retain grants or supersede an active restore.
    if (generation && rows.size) {
      const account = this.account()
      const expiry = setTimeout(() => this.endRestore(), 60_000).unref()
      this.restoring = { generation, account, rows, expiry }
    }
    return index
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
    this.restoring?.rows.delete(owner)
  }
  async restore(input: Ops['restoreFiles'][0]) {
    const batch = this.restoring
    if (!batch || batch.generation !== input.generation) return
    if ('finish' in input) {
      this.endRestore()
      return
    }
    const owner = this.owner(input)
    if (!owner) return
    const draft = batch.rows.get(owner)
    if (!draft || draft.key !== input.key || draft.profile !== input.profile) return
    const current = () =>
      this.restoring === batch && batch.rows.get(owner) === draft &&
      this.account() === batch.account && this.owner(input) === owner
    return this.recovery.run(async () => {
      if (!current()) return
      this.drafts.assertUnlocked()
      const prepared: (() => Attachment)[] = []
      // One file at a time per chat. Other chats can progress even when a
      // volume is slow. Never publish half of a superseded selection.
      for (const grant of draft.files) {
        if (!current()) return
        batch.expiry.refresh()
        prepared.push(await this.files.prepareRecovery(grant))
      }
      // An earlier path may have been replaced while a later check was
      // waiting on a slow volume. Keep rechecks in the same worker slot.
      for (let i = 0; i < prepared.length - 1; i++) {
        if (!current()) return
        batch.expiry.refresh()
        prepared[i] = await this.files.prepareRecovery(draft.files[i])
      }
      if (!current()) return
      this.drafts.assertUnlocked()
      batch.rows.delete(owner)
      return prepared.map(publish => publish())
    })
  }
}
