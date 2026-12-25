import { record, string } from '../src/shared/identity'
import { pinnedSectionId } from '../src/shared/pinnedSection'

type Meta = Record<string, unknown>
type Memory = { members: Record<string, string[]>; gone: string[] }

/**
 * Sections deleted on another device. The iPhone clears the section of every Bot filed in it and leaves a pinned
 * Bot's way home alone, so that Bot still names a section nobody has. The Bots that were filed there tell.
 */
export class SectionMemory {
  private saved?: Memory
  constructor(private file?: { read(): Memory | undefined; save(next: Memory): void }) {}
  private get memory() {
    if (!this.saved) {
      let old: Partial<Memory> | undefined
      try {
        old = this.file?.read()
      } catch {
        /* Locked storage. This run starts from the next read. */
      }
      this.saved = { members: old?.members ?? {}, gone: old?.gone ?? [] }
    }
    return this.saved
  }
  private store(next: Memory) {
    if (JSON.stringify(next) === JSON.stringify(this.memory)) return
    this.saved = next
    try {
      this.file?.save(next)
    } catch {
      /* Still remembered until HQ quits. */
    }
  }
  /** Reads the list as it is now. */
  note(metas: ReadonlyMap<string, Meta>) {
    const { members: before, gone } = this.memory
    const members: Memory['members'] = {}
    for (const [name, meta] of metas) {
      const id = string(meta.sectionId)
      if (id && id !== pinnedSectionId) (members[id] ??= []).push(name)
    }
    const emptied = Object.keys(before).filter((id) => {
      const left = members[id] ? [] : before[id].filter((name) => metas.has(name))
      return left.length > 0 && left.every((name) => !string(metas.get(name)!.sectionId))
    })
    this.store({ members, gone: [...new Set([...gone, ...emptied])].filter((id) => !members[id]).slice(-60) })
  }
  /** A Bot was moved on this Mac. Emptying a section that way does not delete it, and filing a Bot in one brings it back. */
  moved(name: string, from: string, to: string) {
    const { members, gone } = this.memory
    this.store({
      members: Object.fromEntries(
        Object.entries(members).flatMap(([id, names]) => {
          const left = names.filter((member) => member !== name)
          return left.length ? [[id, left]] : []
        }),
      ),
      gone: gone.filter((id) => id !== to && id !== from),
    })
  }
  /** A pinned Bot from a deleted section goes back to none. */
  current(meta: Meta): Meta {
    return meta.sectionId === pinnedSectionId && this.memory.gone.includes(string(record(meta.pinnedFrom).id))
      ? { ...meta, pinnedFrom: null }
      : meta
  }
}
