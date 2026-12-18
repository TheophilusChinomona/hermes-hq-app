import { createHash, randomUUID } from 'node:crypto'
import type { CommandEntry } from '../src/shared/hermesCommands'
import { SealedFile, type VaultCipher } from './continuity'

type Row = CommandEntry & { profile: string; sid: string; owner: string; task?: string; stored?: string }
type Side = 'btw' | 'bg'
const pending = (row: Row) => row.state === 'waiting' || row.state === 'starting'
const lost = 'The connection ended before Hermes confirmed the result. A late answer can still appear here.'
const maximum = 150000
const taskKey = (owner: string, kind: Side, task: string) => JSON.stringify([owner, kind, task])

/** Device-only results. The gateway's transcript, model history and shared settings stay untouched. */
export class CommandHistory {
  private file?: SealedFile<Row[]>
  private cache?: Row[]
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private early = new Map<string, { text: string; time: number }>()
  private sessions = new Map<string, string>()
  constructor(
    private home: (profile: string) => string | undefined = (profile) => profile,
    private changed: (profile: string, sid: string) => void = () => {},
    storage?: { root: string; cipher: VaultCipher },
    private warn: (message: string) => void = () => {},
  ) {
    if (storage) this.file = new SealedFile<Row[]>(storage.root, storage.cipher, 'command-history')
  }
  private owner(profile: string) {
    const home = this.home(profile)
    return home
      ? createHash('sha256')
          .update(JSON.stringify([home, profile]))
          .digest('hex')
      : ''
  }
  private rows() {
    if (!this.cache) {
      const rows = this.file?.read() ?? []
      if (!Array.isArray(rows)) throw Error('Couldn’t open command results on this device.')
      this.cache = rows.map((row) => (pending(row) ? { ...row, state: 'lost', text: lost } : row))
    }
    return this.cache
  }
  private save() {
    const rows = this.rows()
    let size = 0
    let available = 200 - rows.filter(pending).length
    this.cache = rows.filter(
      (row) => pending(row) || (available-- > 0 && (size += row.command.length + row.text.length) < 1800000),
    )
    if (this.cache.length) this.file?.save(this.cache)
    else this.file?.clear()
  }
  private publish(row: Row) {
    try {
      this.save()
    } catch {
      this.warn('Couldn’t save the command result. Keep this window open and unlock secure storage.')
    }
    this.changed(row.profile, row.sid)
  }
  // A resumed chat can have a new live ID. Only join IDs the gateway has
  // bound to the same persistent record under the same profile identity.
  attach(profile: string, sid: string, stored?: string | null) {
    if (!stored) return
    this.sessions.set(JSON.stringify([profile, sid]), stored)
    if (this.sessions.size > 512) this.sessions.delete(this.sessions.keys().next().value!)
  }
  private matches(row: Row, profile: string, sid: string, owner: string) {
    const stored = this.sessions.get(JSON.stringify([profile, sid]))
    return (
      row.profile === profile &&
      row.owner === owner &&
      (stored && row.stored ? stored === row.stored : row.sid === sid)
    )
  }
  list(profile: string, sid: string): CommandEntry[] {
    const owner = this.owner(profile)
    if (!owner) return []
    return this.rows()
      .filter((row) => this.matches(row, profile, sid, owner))
      .filter((row, index) => index < 40 || pending(row))
      .map(({ id, command, kind, state, text, time }) => ({ id, command, kind, state, text, time }))
  }
  start(profile: string, sid: string, command: string, kind: CommandEntry['kind']) {
    const owner = this.owner(profile)
    if (!owner) throw Error('Reopen this Bot before running the command.')
    const rows = this.rows()
    const running = rows.filter(pending)
    if (
      running.some(
        (row) =>
          this.matches(row, profile, sid, owner) &&
          ((kind === 'compress' && row.kind === kind) || row.command === command),
      )
    )
      throw Error('This command is already running. Check its result in the chat.')
    if (running.length >= 40) throw Error('Wait for a command to finish before starting another.')
    const row: Row = {
      id: randomUUID(),
      profile,
      sid,
      owner,
      command,
      kind,
      state: 'starting',
      text: 'Waiting for Hermes…',
      time: Date.now(),
      stored: this.sessions.get(JSON.stringify([profile, sid])),
    }
    rows.unshift(row)
    try {
      this.save()
    } catch (e) {
      this.cache = rows.filter((r) => r !== row)
      throw e
    }
    this.changed(profile, sid)
    return row.id
  }
  finish(id: string, text: string, state: 'done' | 'failed' | 'lost' = 'done') {
    const row = this.rows().find((r) => r.id === id)
    if (!row || (!pending(row) && row.state !== 'lost') || row.owner !== this.owner(row.profile)) return
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    // A late result should be visible even after hundreds of newer reports.
    const rows = this.rows()
    const index = rows.indexOf(row)
    if (index > 0) {
      rows.splice(index, 1)
      rows.unshift(row)
    }
    row.state = state
    row.text = text.slice(0, maximum)
    this.publish(row)
  }
  accept(id: string, task: string) {
    const row = this.rows().find((r) => r.id === id)
    if (
      !row ||
      !['starting', 'lost'].includes(row.state) ||
      row.owner !== this.owner(row.profile) ||
      (row.kind !== 'btw' && row.kind !== 'bg')
    )
      return
    if (
      !task ||
      task.length > 512 ||
      this.rows().some((r) => r !== row && r.task === task && row.owner === r.owner && r.kind === row.kind)
    )
      throw Error('Hermes didn’t identify a unique task. Check the chat before trying again.')
    row.task = task
    row.state = 'waiting'
    row.text = row.kind === 'btw' ? 'Waiting for a side answer…' : 'Running in the background…'
    const timer = setTimeout(
      () => {
        this.timers.delete(id)
        this.finish(id, 'Hermes has not answered after an hour. A late answer can still appear here.', 'lost')
      },
      Math.max(0, row.time + 3_600_000 - Date.now()),
    )
    timer.unref()
    this.timers.set(id, timer)
    const key = taskKey(row.owner, row.kind, task)
    const early = this.early.get(key)
    if (early && early.time >= row.time) {
      this.early.delete(key)
      this.complete(row.profile, row.kind, task, early.text)
    } else this.publish(row)
  }
  complete(profile: string, kind: Side, task: string, text: string) {
    if (!task || task.length > 512) return
    const owner = this.owner(profile)
    if (!owner) return
    const rows = this.rows()
    const row = rows.find((r) => r.owner === owner && r.task === task && r.kind === kind)
    if (row) {
      // The parent session may have rotated since admission. The gateway task
      // receipt, never the currently displayed chat, identifies the owner.
      this.finish(
        row.id,
        text || 'Hermes returned an empty answer.',
        !text || /^error\s*:/i.test(text.trim()) ? 'failed' : 'done',
      )
    } else if (rows.some((r) => r.owner === owner && r.kind === kind && r.state === 'starting')) {
      const key = taskKey(owner, kind, task)
      if (!this.early.has(key)) this.early.set(key, { text: text.slice(0, maximum), time: Date.now() })
      if (this.early.size > 32) this.early.delete(this.early.keys().next().value!)
    }
  }
  disconnect(profile?: string) {
    if (!this.cache) return
    for (const row of this.cache)
      if (pending(row) && (!profile || row.profile === profile)) this.finish(row.id, lost, 'lost')
  }
  forget(profile: string, sid?: string) {
    const rows = this.rows()
    const owner = this.owner(profile)
    this.cache = rows.filter((row) =>
      sid ? !this.matches(row, profile, sid, owner) : row.profile !== profile,
    )
    for (const key of this.sessions.keys()) {
      const [p, s] = JSON.parse(key)
      if (profile === p && (!sid || sid === s)) this.sessions.delete(key)
    }
    for (const [id, timer] of this.timers)
      if (!this.cache.some((row) => row.id === id)) {
        clearTimeout(timer)
        this.timers.delete(id)
      }
    for (const key of this.early.keys()) if (JSON.parse(key)[0] === owner) this.early.delete(key)
    if (this.cache.length !== rows.length) this.save()
  }
}
