import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { notificationPreview } from '../src/shared/notificationPreview'

export type Deadline = { id: string; at: number; title: string }
type Batch = { schedule: { key: string; body: string; at: number }[]; keep: string[] }
export type Driver = { syncTasks: (json: string) => Promise<string[]> }
export function reminderKey(d: Deadline) {
  return (
    'hq.task.' +
    createHash('sha256')
      .update(JSON.stringify([d.id, d.at]))
      .digest('hex')
  )
}
export function reminderBatch(rows: Deadline[], now: number): Batch {
  const keep: string[] = []
  const schedule: Batch['schedule'] = []
  const deadlines = new Map<string, Deadline>()
  for (const d of rows) {
    if (!d || typeof d.id !== 'string' || !d.id || !Number.isSafeInteger(d.at) || typeof d.title !== 'string')
      continue
    deadlines.set(d.id, d)
  }
  for (const d of [...deadlines.values()].sort((a, b) => a.at - b.at)) {
    const key = reminderKey(d)
    if (d.at <= now) {
      if (d.at > now - 86400000) keep.push(key)
    } else if (schedule.length < 60)
      schedule.push({
        key,
        at: d.at,
        body: notificationPreview(d.title, 160) || 'Open Tasks to review your deadline.',
      })
  }
  return { keep: keep.slice(-60), schedule }
}
// The local window owns delivery until it closes or the app quits. Serialize
// both directions of the handoff, keeping only hashes across launches.
export class QuitReminders {
  private batch?: Batch
  private previous = new Set<string>()
  private deadlines?: Map<string, string>
  private opened = new Set<string>()
  keys() {
    return [...this.previous]
  }
  /** Take back everything a removed gateway scheduled. */
  async clear() {
    this.batch = undefined
    this.deadlines = undefined
    this.clearing = this.clearing.then(async () => {
      if (!this.previous.size) return
      await this.driver.syncTasks(JSON.stringify({ keep: [], schedule: [] }))
      this.remember([])
    })
    await this.clearing
  }
  accepts(key: string) {
    return /^hq\.task\.[a-f0-9]{64}$/.test(key) && !this.opened.has(key) && this.previous.has(key)
  }
  resolve(key: string) {
    if (!this.accepts(key)) return { ready: true }
    if (!this.deadlines) return { ready: false }
    this.opened.add(key)
    return { ready: true, task: this.deadlines.get(key) }
  }
  private clearing = Promise.resolve()
  private handoff?: Promise<void>
  private signature?: string
  private quitting = false
  constructor(
    private driver: Driver,
    private file: string,
    private prepare?: () => void,
  ) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(saved)) this.previous = new Set(saved.filter((k) => typeof k === 'string'))
    } catch {
      /* First launch. */
    }
  }
  async refresh(rows: Deadline[]) {
    if (this.quitting) return []
    this.handoff = undefined
    const now = Date.now()
    const batch = (this.batch = reminderBatch(rows, now))
    this.deadlines = new Map(
      rows.flatMap((d) => {
        if (!d) return []
        const id = reminderKey(d)
        return batch.keep.includes(id) ? [[id, d.id] as const] : []
      }),
    )
    const signature = JSON.stringify(batch.keep)
    if (this.signature !== signature) {
      this.signature = signature
      this.clearing = this.clearing
        .then(async () => {
          await this.driver.syncTasks(JSON.stringify({ keep: batch.keep, schedule: [] }))
          // A future alert transferred on a previous quit has just been
          // withdrawn. It must be eligible for delivery by the window.
          const retained = batch.keep.filter(key => this.previous.has(key))
          if (retained.length !== this.previous.size) this.remember(retained)
        })
        .catch(() => {
          this.signature = undefined
        })
    }
    await this.clearing
    return rows.filter((d) => d && d.at <= now && this.previous.has(reminderKey(d))).map((d) => d.id)
  }
  private remember(keys: string[]) {
    this.previous = new Set(keys)
    this.prepare?.()
    writeFileSync(this.file, JSON.stringify([...this.previous]), { mode: 0o600 })
  }
  suspend() {
    if (this.handoff) return this.handoff
    const batch = this.batch
    if (!batch) return this.clearing
    this.signature = undefined
    this.deadlines = undefined
    const transfer = this.clearing.then(async () => {
      const accepted = new Set(await this.driver.syncTasks(JSON.stringify(batch)))
      const scheduled = batch.schedule.map(row => row.key).filter(key => accepted.has(key))
      this.remember([...scheduled, ...batch.keep.filter(key => this.previous.has(key))])
    })
    this.handoff = transfer
    this.clearing = transfer.catch(() => {
      if (this.handoff === transfer) this.handoff = undefined
    })
    return transfer
  }
  quit() {
    this.quitting = true
    return this.suspend()
  }
}
