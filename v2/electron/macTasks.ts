import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { ReminderInput, ReminderOutput, ReminderCandidate } from '../src/shared/macTasks'
import { serializeTaskFields, type TaskFields } from '../src/shared/tasks'
import { record, string } from '../src/shared/identity'
import { callMac, type MacBridge } from './macAccess'

export type ReminderRow = { id: string; fields: TaskFields }
export type ReminderStore = (
  rows?: ReminderRow[],
) => Promise<{ known: string[]; repeats: string[]; added: number }>
type MacHooks = {
  native?: MacBridge
  owner: (profile: string) => string | undefined
  records: ReminderStore
  privacy: () => Promise<void>
}
type Review = {
  ticket: string
  profile: string
  owner: string
  offset: number
  created: number
  items: Map<string, ReminderRow>
}
const stale = 'Reminders or Tasks changed. Review the import again.'
const cut = (value: string, n: number) => value.slice(0, n).replace(/[\uD800-\uDBFF]$/, '')
function fieldsOf(item: unknown, repeats: string[]) {
  const r = record(item)
  const id = string(r.id)
  if (!id || id.length > 200 || /[\x00-\x1f]/.test(id) || r.completed === true) throw Error(stale)
  const title = string(r.title).trim(),
    notes = string(r.notes).trim()
  const draft = {
    title: cut(title, 200),
    notes: cut(notes, 4000),
    who: 'me',
    ...(r.due ? { due: r.due } : {}),
    ...(r.repeat && repeats.includes(string(r.repeat)) ? { repeat: r.repeat } : {}),
  }
  const fields = serializeTaskFields(draft)
  const view: Omit<ReminderCandidate, 'key'> = {
    title: fields.title!,
    notes: fields.notes || '',
    list: string(r.list).slice(0, 250),
    due: fields.due || undefined,
    repeat: fields.repeat || undefined,
    shortened: title !== fields.title || notes !== fields.notes,
  }
  return { row: { id, fields }, view }
}

export class MacTasks {
  private plan?: Review
  private timer?: ReturnType<typeof setTimeout>
  private version = 0
  private lifecycle = new AbortController()
  constructor(private host: MacHooks) {}
  close() {
    this.version++
    this.lifecycle.abort()
    this.lifecycle = new AbortController()
    this.plan = undefined
    clearTimeout(this.timer)
  }
  private check(profile: string, owner: string, version: number) {
    if (version !== this.version || this.host.owner(profile) !== owner) throw Error(stale)
  }
  private async read(offset: number, repeats: string[]) {
    const data = await callMac(this.host.native!, { action: 'import', offset }, this.lifecycle.signal)
    if (data.status !== 'done')
      throw Error('Could not read Apple Reminders. Check permissions and try again.')
    const { items, total } = record(data.result)
    if (
      !Array.isArray(items) ||
      items.length > 50 ||
      typeof total !== 'number' ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      offset > total ||
      items.length !== Math.min(50, total - offset)
    )
      throw Error(stale)
    const page = items.map((item) => fieldsOf(item, repeats))
    if (new Set(page.map((item) => item.row.id)).size !== items.length) throw Error(stale)
    return { page, total }
  }
  async run(q: ReminderInput): Promise<ReminderOutput> {
    if (q.action === 'discard') {
      if (this.plan?.ticket === q.ticket && this.plan.profile === q.profile) this.close()
      return {}
    }
    if (q.action === 'privacy') {
      await this.host.privacy()
      return {}
    }
    const owner = this.host.owner(q.profile)
    if (!owner) throw Error('Open Tasks on the selected Hermes account first.')
    if (!this.host.native) throw Error('Use the installed Mac app to import Apple reminders.')
    if (q.action === 'preview') {
      this.close()
      const version = this.version,
        offset = q.offset ?? 0
      if (!Number.isSafeInteger(offset) || offset < 0 || offset % 50 !== 0) throw Error(stale)
      const { known, repeats } = await this.host.records()
      this.check(q.profile, owner, version)
      const permission = await this.host.native({ action: 'authorize', kind: 'reminders' })
      this.check(q.profile, owner, version)
      if (permission.permission !== 'allowed')
        throw Error('Allow Reminders in System Settings, then try again.')
      const { page, total } = await this.read(offset, repeats)
      this.check(q.profile, owner, version)
      const seen = new Set(known)
      const plan: Review = {
        ticket: randomUUID(),
        profile: q.profile,
        owner,
        offset,
        created: Date.now(),
        items: new Map(),
      }
      const items = page.flatMap(({ row, view }) => {
        if (seen.has(row.id)) return []
        const key = randomUUID()
        plan.items.set(key, row)
        return [{ key, ...view }]
      })
      this.plan = plan
      this.timer = setTimeout(() => this.close(), 300000)
      this.timer.unref()
      const next = offset + page.length
      return {
        preview: {
          ticket: plan.ticket,
          items,
          total,
          offset,
          duplicates: page.length - items.length,
          ...(next < total ? { more: next } : {}),
        },
      }
    }
    if (q.action !== 'import') throw Error(stale)
    const plan = this.plan
    if (
      !plan ||
      q.ticket !== plan.ticket ||
      plan.owner !== owner ||
      plan.profile !== q.profile ||
      Date.now() - plan.created > 300000 ||
      !Array.isArray(q.keys) ||
      q.keys.length < 1 ||
      q.keys.length > 50 ||
      new Set(q.keys).size !== q.keys.length
    )
      throw Error(stale)
    const rows = q.keys.map((key) => {
      const item = plan.items.get(key)
      if (!item) throw Error(stale)
      return item
    })
    this.close()
    const version = this.version
    // The renderer can choose among opaque keys. Re-read both stores under
    // the original account, and apply only unchanged, reviewed fields.
    const { repeats } = await this.host.records()
    this.check(q.profile, owner, version)
    const { page } = await this.read(plan.offset, repeats)
    this.check(q.profile, owner, version)
    for (const row of rows) {
      if (!page.some((current) => isDeepStrictEqual(current.row, row))) throw Error(stale)
    }
    const { added } = await this.host.records(rows)
    return { added }
  }
}
