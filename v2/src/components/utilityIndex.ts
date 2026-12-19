import { messageArtifacts, safeArtifactPath } from '../shared/artifacts'
import { fileLinks } from '../shared/messages'
import type { Attachment, Message } from '../shared/types'

export type IndexMode = 'library' | 'links' | 'artifacts' | 'room'
export type Entry = { files: Attachment[]; links: [string, string][] }
export type Hit = Entry & { message: Message }
export type Batch = { mode: IndexMode; rows: Message[] }

// The renderer owns the original attachments, display text and actions. Never
// clone previews, drafts, tool inputs, access tokens or room grants to a worker.
export function indexInput(mode: IndexMode, m: Message): Message {
  const row = { id: '', time: 0, role: m.role, text: m.text }
  if (mode !== 'artifacts') return row
  if (m.role === 'tool')
    return { ...row, text: '', name: m.name, result: m.result, imagePath: m.imagePath, stopped: m.stopped }
  const files = m.files
    ?.filter((f) => f.path && !f.roomFile)
    .map(({ path, bytes, mime }) => ({ path, bytes, mime, id: '', name: '' }))
  return { ...row, files }
}

export function indexEntry(mode: IndexMode, row: Message): Entry {
  if (mode === 'artifacts')
    return { files: messageArtifacts(row).filter((f) => f.path && safeArtifactPath(f.path)), links: [] }
  const files =
    mode === 'library' ? fileLinks(row.text).filter((f) => f.path && safeArtifactPath(f.path)) : []
  const links: [string, string][] = []
  for (const match of row.text.matchAll(/https?:\/\/[^\s<>()\]"']+/gi)) {
    const url = match[0].replace(/[,:.;!?*]+$/, '')
    try {
      const parsed = new URL(url)
      if (!parsed.username && !parsed.password) links.push([url, parsed.host])
    } catch {
      /* Ignore incomplete links. */
    }
  }
  return { files, links }
}

function eligible(mode: IndexMode, row: Message) {
  // A streaming URL may still change or be removed. Index the visible
  // segment as soon as it settles, independently of the rest of the turn.
  if (row.pending && row.role === 'assistant') return false
  if (mode === 'artifacts')
    return (
      !row.delivery &&
      !row.pending &&
      !row.toolFailed &&
      !row.commentary &&
      (row.role === 'tool' || row.role === 'assistant' || row.role === 'user')
    )
  return (
    (row.role === 'assistant' || row.role === 'user') &&
    (mode !== 'room' || (!row.delivery && !!row.files?.length))
  )
}

// The docked and expanded panels can display the same revision. Share only
// weak, mode-specific projections. No cache key contains a chat or message ID.
const entries: Record<IndexMode, WeakMap<Message, Hit | null>> = {
  library: new WeakMap(),
  links: new WeakMap(),
  artifacts: new WeakMap(),
  room: new WeakMap(),
}

// Message objects are immutable revisions. IDs alone repeat across chats and
// survive edits. A worker answer can only fill the exact revision it was sent.
export class RevisionIndex {
  private entries: WeakMap<Message, Hit | null>
  private complete = new WeakMap<Message[], Hit[]>()
  private previous: Hit[][] = []

  constructor(readonly mode: IndexMode) {
    this.entries = entries[mode]
  }

  commit(message: Message, entry: Entry) {
    const files = this.mode === 'artifacts' ? entry.files : [...(message.files ?? []), ...entry.files]
    if (this.mode === 'artifacts')
      for (const source of message.files ?? []) {
        if (!source.path || !(source.cached || source.missing)) continue
        const file = files.find((f) => f.path === source.path)
        if (file) Object.assign(file, { cached: source.cached, missing: source.missing })
      }
    this.entries.set(
      message,
      files.length || entry.links.length ? { message, files, links: entry.links } : null,
    )
  }

  read(pages: Message[][]) {
    const missing: Message[] = []
    let length = 0
    const work = pages.map((rows) => {
      const ready = this.complete.get(rows)
      if (!ready)
        for (const m of rows) {
          if (this.entries.has(m) || !eligible(this.mode, m)) continue
          if (this.mode === 'room') this.commit(m, { files: [], links: [] })
          else {
            missing.push(m)
            length += this.mode === 'artifacts' && m.role === 'tool' ? (m.result?.length ?? 0) : m.text.length
          }
        }
      return ready
    })
    if (missing.length <= 32 && length <= 32768) {
      for (const m of missing) this.commit(m, indexEntry(this.mode, indexInput(this.mode, m)))
      missing.length = 0
    }
    const hits = pages.map((rows, i) => {
      if (work[i]) return work[i]
      const items: Hit[] = []
      for (const m of rows) {
        const hit = this.entries.get(m)
        if (hit) items.push(hit)
      }
      const previous = this.previous[i]
      const result =
        previous && previous.length === items.length && items.every((h, j) => h === previous[j])
          ? previous
          : items
      if (!missing.length) this.complete.set(rows, result)
      return result
    })
    if (hits.length !== this.previous.length || hits.some((list, i) => list !== this.previous[i]))
      this.previous = hits
    return { hits: this.previous, missing }
  }
}

export function libraryItems(hits: Hit[], room?: string) {
  const files = new Map<string, Attachment>()
  const links = new Map<string, string>()
  for (let i = hits.length - 1; i >= 0; i--) {
    for (const f of hits[i].files) {
      if (room ? !f.roomFile || 'room:' + f.roomFile.room_id !== room : f.roomFile) continue
      const key = f.path || f.id
      if (!files.has(key)) files.set(key, f)
    }
    for (const [url, host] of hits[i].links) links.set(url, host)
  }
  return { files: [...files.values()], links: [...links] }
}

// The transcript has no change log. Compare references to detect replacements
// anywhere, allocating a new list only if the tool subsequence changed.
export function toolRows(rows: Message[], previous: Message[]) {
  let next: Message[] | undefined
  let count = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = rows[i]
    if (m.role !== 'tool') continue
    if (!next && previous[count] !== m) next = previous.slice(0, count)
    next?.push(m)
    count++
  }
  return next ?? (count === previous.length ? previous : previous.slice(0, count))
}
