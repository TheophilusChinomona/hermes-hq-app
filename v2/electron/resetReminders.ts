import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { uiText } from '../src/shared/localization'
import type { Driver } from './quitReminders'

export type ResetReminder = { key: string; at: number; title: string; body: string }
export type ResetQuestion =
  | { action: 'list' }
  | { action: 'set'; id: string; at: number; title: string; body: string }
  | { action: 'cancel'; id: string }
type Show = (reminder: ResetReminder) => void
const limit = 50,
  longest = 400 * 86400000,
  day = 86400000
const prefix = 'hq.usage.'
const line = (value: unknown, max: number): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
const valid = (row: ResetReminder) =>
  !!row &&
  /^hq\.usage\.[a-f0-9]{64}$/.test(row.key) &&
  Number.isSafeInteger(row.at) &&
  line(row.title, 200) &&
  line(row.body, 400)

/** "Remind me when it resets". macOS holds each reminder itself, so it arrives after HQ quits.
 * Where it can't, HQ shows it while it is open, or at its next launch within a day. */
export class ResetReminders {
  private rows: ResetReminder[] = []
  private timer?: ReturnType<typeof setTimeout>
  private tail: Promise<unknown> = Promise.resolve()
  constructor(
    private file: string,
    private show: Show,
    private driver?: Driver,
  ) {
    try {
      const saved: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(saved)) this.rows = saved.filter(valid).slice(0, limit)
    } catch {
      /* First use. */
    }
  }
  start() {
    this.arm()
  }
  private keep(rows: ResetReminder[]) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    writeFileSync(this.file, JSON.stringify(rows), { mode: 0o600 })
    this.rows = rows
  }
  /** Drops what has passed. Without macOS's own schedule, this is also what shows it. */
  private arm() {
    clearTimeout(this.timer)
    const now = Date.now(),
      due = this.rows.filter((row) => row.at <= now)
    if (due.length) {
      try {
        this.keep(this.rows.filter((row) => row.at > now))
      } catch {
        this.rows = this.rows.filter((row) => row.at > now)
      }
      if (!this.driver) for (const row of due) if (row.at > now - day) this.show(row)
    }
    if (!this.rows.length) return
    this.timer = setTimeout(
      () => this.arm(),
      Math.min(3600000, Math.max(1, Math.min(...this.rows.map((row) => row.at)) - now)),
    )
    this.timer.unref?.()
  }
  private key(gateway: string, id: string) {
    return (
      prefix +
      createHash('sha256')
        .update(JSON.stringify([gateway, id]))
        .digest('hex')
    )
  }
  private async schedule(rows: ResetReminder[]) {
    if (!this.driver) return new Set(rows.map((row) => row.key))
    return new Set(
      await this.driver.syncTasks(
        JSON.stringify({ prefix, ask: rows.length > 0, keep: rows.map((row) => row.key), schedule: rows }),
      ),
    )
  }
  run(gateway: string, q: ResetQuestion, ids: string[] = []): Promise<{ set: string[]; denied?: boolean }> {
    const work = this.tail.then(async () => {
      this.arm()
      if (q.action === 'set') {
        if (
          !line(q.id, 512) ||
          !Number.isSafeInteger(q.at) ||
          q.at <= Date.now() ||
          q.at > Date.now() + longest ||
          !line(q.title, 200) ||
          !line(q.body, 400)
        )
          throw Error(uiText('This allowance has no upcoming reset.'))
        const key = this.key(gateway, q.id)
        const rows = [
          ...this.rows.filter((row) => row.key !== key),
          { key, at: q.at, title: q.title, body: q.body },
        ]
        if (rows.length > limit) throw Error(uiText('Cancel another reset reminder first.'))
        if (!(await this.schedule(rows)).has(key)) return { ...this.list(gateway, ids), denied: true }
        this.keep(rows)
      } else if (q.action === 'cancel') {
        if (!line(q.id, 512)) throw Error('Choose a reset reminder.')
        const rows = this.rows.filter((row) => row.key !== this.key(gateway, q.id))
        if (rows.length !== this.rows.length) {
          await this.schedule(rows)
          this.keep(rows)
        }
      } else if (q.action !== 'list') throw Error('Choose a reset reminder.')
      this.arm()
      return this.list(gateway, ids)
    })
    this.tail = work.catch(() => {})
    return work
  }
  private list(gateway: string, ids: string[]) {
    const held = new Set(this.rows.map((row) => row.key))
    return { set: ids.filter((id) => held.has(this.key(gateway, id))) }
  }
}
