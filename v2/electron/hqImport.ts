import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { SealedFile, type VaultCipher } from './continuity'
import { accountDigest,scanHQ, type LegacyScan } from './hqReader'
import type { Files } from './files'
import type { LegacyContent, LegacyPreview, LegacyRequest, LegacyResult } from '../src/shared/legacy'

type Archive = { data: LegacyPreview; owners: Record<string, string>; folder: string }
type Index = { active?: Archive; previous?: Archive }
type Scan = { token: string; key: string; expires: number; owners: Record<string, string>; scan: LegacyScan }
type Saved = { content: LegacyContent; files: { name: string; size: number; parts: number }[] }
const changed = 'The gateway or profile changed. Connect to the original account and try again.'
const missing = 'The import review expired. Choose the folder again.'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const chunkSize = 4 * 1024 * 1024
export class HQImport {
  private staged?: Scan
  private busy = false
  constructor(
    private root: string,
    private cipher: VaultCipher,
    private account: () => string | undefined,
    private roster: () => Map<string, string>,
    private pick: () => Promise<string | undefined>,
    private files: Pick<Files, 'stage'>,
  ) {}
  private index(key: string) {
    return new SealedFile<Index>(this.root, this.cipher, 'import-' + accountDigest(key))
  }
  private path(folder: string) {
    if (!/^[0-9a-f-]{36}$/.test(folder)) throw Error(changed)
    return join(this.root, 'HQ Imports', folder)
  }
  private file<T>(folder: string, name: string) {
    return new SealedFile<T>(this.path(folder), this.cipher, name)
  }
  private remove(a?: Archive) {
    if (a) rmSync(this.path(a.folder), { recursive: true, force: true })
  }
  private owners() {
    return Object.fromEntries(
      [...this.roster()].map(([p, id]) => [p, hash(id)]).sort(([a], [b]) => a.localeCompare(b)),
    )
  }
  private valid(key: string, saved: Record<string, string>) {
    const owners = this.owners()
    if (this.account() !== key || !Object.entries(saved).every(([p, id]) => owners[p] === id))
      throw Error(changed)
  }
  private async commit(key: string, old: Index, stage: Scan) {
    const folder = randomUUID()
    const archive: Archive = { folder, data: stage.scan.data, owners: stage.owners }
    try {
      for (const item of stage.scan.items) {
        const { id } = item.info
        const files = item.files.map(({ name, bytes }, i) => {
          const parts = Math.ceil(bytes.length / chunkSize)
          for (let n = 0; n < parts; n++) {
            this.file<string>(folder, id + '-' + i + '-' + n).save(
              bytes.subarray(n * chunkSize, (n + 1) * chunkSize).toString('base64'),
            )
          }
          return { name, size: bytes.length, parts }
        })
        this.file<Saved>(folder, id).save({ content: item.content, files })
        // Give the chat window and incoming gateway events a turn between records.
        await new Promise<void>((done) => setImmediate(done))
      }
      this.valid(key, archive.owners)
      this.index(key).save({ active: archive, previous: old.active })
    } catch (e) {
      this.remove(archive)
      throw e
    }
    this.remove(old.previous)
    return { archive: archive.data, allowUndo: true, notice: 'Imported a local copy. Nothing was sent.' }
  }
  async request(q: LegacyRequest): Promise<LegacyResult> {
    if (this.busy) throw Error('Wait for the current import to finish.')
    if (q.action === 'cancel') {
      if (q.review === this.staged?.token) this.staged = undefined
      return {}
    }
    const key = this.account()
    if (!key)
      throw Error(
        'Sign in to the original gateway first. For a password account, sign in again to confirm the username.',
      )
    this.busy = true
    try {
      const store = this.index(key)
      const index = store.read() ?? {}
      let active = index.active
      if (active && q.action !== 'undo') {
        try {
          this.valid(key, active.owners)
        } catch {
          if (q.action === 'scan') active = undefined
          else if (q.action === 'status')
            return {
              archive: {
                id: active.data.id,
                date: active.data.date,
                state: { docs: {}, unread: [], seen: {} },
                skipped: active.data.items.length,
                items: [],
                files: 0,
              },
              allowUndo: true,
              notice: 'The original Bots are unavailable or changed. Reconnect them or remove this copy.',
            }
          else throw Error(changed)
        }
      }
      if (q.action === 'undo') {
        if (!active || active.data.id !== q.review) throw Error(changed)
        if (index.previous) {
          try {
            this.valid(key, index.previous.owners)
          } catch {
            this.remove(index.previous)
            index.previous = undefined
          }
        }
        if (index.previous) store.save({ active: index.previous })
        else store.clear()
        this.remove(active)
        this.staged = undefined
        return {
          archive: index.previous?.data,
          allowUndo: !!index.previous,
          notice: 'Removed the imported copy. The source folder is unchanged.',
        }
      }
      if (q.action === 'scan') {
        const folder = await this.pick()
        if (!folder) return { archive: active?.data, allowUndo: !!active }
        const owners = this.owners()
        this.valid(key, owners)
        const scan = await scanHQ(folder, key, new Set(Object.keys(owners)))
        this.valid(key, owners)
        this.staged = undefined
        if (
          active &&
          active.data.id === scan.data.id &&
          JSON.stringify(active.owners) === JSON.stringify(owners)
        )
          return { archive: active.data, allowUndo: true, notice: 'This copy is already imported.' }
        const token = randomUUID()
        this.staged = { key, owners, scan, token, expires: Date.now() + 300000 }
        setTimeout(() => {
          if (this.staged?.token === token) this.staged = undefined
        }, 300000).unref()
        return { preview: { ...scan.data, id: token }, archive: active?.data, allowUndo: !!active }
      }
      if (q.action === 'import') {
        const staged = this.staged
        if (!staged || staged.key !== key || staged.token !== q.review || staged.expires < Date.now())
          throw Error(missing)
        this.valid(key, staged.owners)
        this.staged = undefined
        return await this.commit(key, index, staged)
      }
      if (active) this.valid(key, active.owners)
      if (q.action === 'status') return { archive: active?.data, allowUndo: !!active }
      if (q.action !== 'read' && q.action !== 'recover') throw Error(missing)
      if (!active || q.archive !== active.data.id) throw Error(changed)
      const item = active.data.items.find((it) => it.id === q.item)
      if (!item) throw Error(changed)
      const row = this.file<Saved>(active.folder, item.id).read()
      if (!row) throw Error('The imported copy is incomplete. Reimport it from the original folder.')
      if (q.action === 'read') return { content: row.content }
      if (!item.profile || !['draft', 'queued'].includes(item.kind)) throw Error(changed)
      const attachments = []
      for (const [i, file] of row.files.entries()) {
        const bytes = new Uint8Array(file.size)
        let size = 0
        for (let n = 0; n < file.parts; n++) {
          const encoded = this.file<string>(active.folder, item.id + '-' + i + '-' + n).read()
          if (!encoded) throw Error('An imported file is missing.')
          const chunk = Buffer.from(encoded, 'base64')
          bytes.set(chunk, size)
          size += chunk.length
        }
        if (size !== bytes.length) throw Error('An imported file is damaged.')
        this.valid(key, active.owners)
        attachments.push(await this.files.stage(file.name, bytes.buffer))
      }
      this.valid(key, active.owners)
      return { content: { ...row.content, attachments } }
    } finally {
      this.busy = false
    }
  }
}
