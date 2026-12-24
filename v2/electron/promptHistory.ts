import { createHash } from 'node:crypto'
import { mergePrompts, pastPrompt, type PastPrompt } from '../src/shared/pastPrompts'
import { SealedFile, type VaultCipher } from './continuity'

type Shelf = { cleared: number; bots: Record<string, PastPrompt[]> }

/** Past messages for the composer, on this device only. Hermes has its own shared list, which HQ never reads or writes. */
export class PromptHistory {
  private file: SealedFile<Shelf>
  private cache?: Shelf
  constructor(private home: (profile: string) => string | undefined, root: string, cipher: VaultCipher) {
    this.file = new SealedFile(root, cipher, 'past-prompts')
  }
  private owner(profile: string) {
    const home = this.home(profile)
    return home && createHash('sha256').update(JSON.stringify([home, profile])).digest('hex')
  }
  private shelf() {
    return (this.cache ??= this.file.read() ?? { cleared: 0, bots: {} })
  }
  private save(next: Shelf) {
    this.file.save(next)
    this.cache = next
  }
  list(profile: string) {
    const owner = this.owner(profile)
    return owner ? (this.shelf().bots[owner] ?? []).map((row) => row.text) : []
  }
  add(profile: string, rows: PastPrompt[]) {
    const owner = this.owner(profile)
    if (!owner || !Array.isArray(rows)) return []
    const { cleared, bots } = this.shelf()
    const saved = bots[owner] ?? []
    const added = rows.slice(-1000).flatMap(({ text, time }) => {
      const value = typeof text === 'string' ? pastPrompt(text) : undefined
      // An open chat still shows its older messages. Clearing must not bring them back.
      return value && Number.isFinite(time) && time > cleared ? [{ text: value, time }] : []
    })
    const next = mergePrompts(saved, added)
    if (JSON.stringify(next) !== JSON.stringify(saved)) this.save({ cleared, bots: { ...bots, [owner]: next } })
    return next.map((row) => row.text)
  }
  forget(profile: string) {
    const owner = this.owner(profile)
    if (!owner || !this.shelf().bots[owner]) return
    const { [owner]: _, ...bots } = this.shelf().bots
    this.save({ ...this.shelf(), bots })
  }
  clear(now = Date.now()) {
    this.save({ cleared: now, bots: {} })
  }
}
