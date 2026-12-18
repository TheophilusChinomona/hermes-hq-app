import { record, string } from '../src/shared/identity'
import {
  navigationCommands,
  shortcutCommands,
  shortcutWrites,
  shortcutTarget,
  type ShortcutCommand,
  type ShortcutRequest,
  type ShortcutEvent,
  type ShortcutOps,
  type ShortcutResult,
} from '../src/shared/macShortcuts'
import type { MacBridge } from './macAccess'
import type { Attachment } from '../src/shared/types'

export type ShortcutWindow = {
  scope: string
  generations: () => Record<string, string>
  writable: () => boolean
  emit: (event: ShortcutEvent) => void
  prepare: (path: string, message: string, valid: () => boolean) => Promise<Attachment[]>
}
type Request = ShortcutOps['macShortcut'][0]
type Pending = {
  target: ShortcutWindow
  request: ShortcutRequest
  timer: ReturnType<typeof setTimeout>
  dispatched: boolean
}
const changed = 'The selection changed. Open the right gateway and choose it again.'
const check = 'The shortcut stopped. Check the app before trying again.'
const denied = 'Connect to a writable gateway to run this shortcut.'

// Only the in-process Swift module can create a request. A renderer may
// announce readiness and reply only to an outstanding ticket for its window.
export class MacShortcuts {
  private native?: MacBridge
  private closed = false
  private ready = new Set<ShortcutWindow>()
  private pending = new Map<string, Pending>()
  private received = new Map<string, number>()
  private busy = new Set<ShortcutWindow>()
  constructor(private select: (foreground: boolean) => ShortcutWindow | undefined) {}
  start(native?: MacBridge) {
    if (!native || this.closed || this.native) return
    this.native = native
    void this.listen(native)
  }
  private async listen(native: MacBridge) {
    try {
      while (!this.closed) {
        const item = await native({ action: 'shortcutNext' })
        if (item.closed || this.closed) return
        if (typeof item.cancel === 'string') {
          const active = this.pending.get(item.cancel)
          if (active) this.detach(active, true)
          continue
        }
        const ticket = string(item.ticket)
        if (!/^[a-f0-9-]{36}$/i.test(ticket)) continue
        const now = Date.now()
        for (const [id, until] of this.received) if (until <= now) this.received.delete(id)
        if (this.pending.has(ticket) || this.received.has(ticket)) continue
        try {
          const expires = Number(item.expires)
          if (!Number.isFinite(expires) || expires <= now || expires > now + 160000) throw Error(check)
          // A reply, rejection or cancellation removes the pending continuation.
          // A redelivery must not run again, even if a different window now has focus.
          this.received.set(ticket, expires)
          const command = string(item.command) as ShortcutCommand
          if (!shortcutCommands.includes(command) || this.pending.size >= 16) throw Error(check)
          const target = this.select(navigationCommands.some((name) => name === command))
          if (!target) throw Error(changed)
          const args = record(item.args)
          const request: ShortcutRequest = {
            ticket,
            expires,
            command,
            args,
            scope: target.scope,
            generations: {},
          }
          const timer = setTimeout(() => this.fail(ticket, check), expires - Date.now())
          timer.unref()
          const row: Pending = { target, request, timer, dispatched: false }
          this.pending.set(ticket, row)
          if (this.ready.has(target)) void this.deliver(row)
        } catch {
          void this.answer(ticket, undefined, check)
        }
      }
    } catch {
      // An older preview may not include App Intents. Chat stays available.
      for (const ticket of this.pending.keys()) this.fail(ticket, check)
    }
  }
  private active(row: Pending) {
    return !this.closed && this.pending.get(row.request.ticket) === row && row.request.expires > Date.now()
  }
  private async deliver(row: Pending) {
    if (row.dispatched || !this.active(row)) return
    row.dispatched = true
    const { request: q, target } = row
    const mutation = shortcutWrites(q.command)
    try {
      if (mutation) {
        if (!target.writable()) throw Error(denied)
        if (this.busy.has(target)) throw Error('Finish the current shortcut first.')
        this.busy.add(target)
        this.mutations.add(q.ticket)
      }
      q.generations = target.generations()
      // Swift resolves even an intentionally omitted Bot before handing off.
      if ((q.command === 'open' || q.command === 'memo') && q.args.bot === undefined) throw Error(changed)
      for (const kind of ['bot', 'project', 'job'] as const) {
        if (q.args[kind] !== undefined) shortcutTarget(q, kind, q.args[kind])
      }
      const { archive, ...args } = q.args
      q.args = args
      if (archive !== undefined) {
        if (typeof archive !== 'string' || q.command !== 'ask') throw Error(check)
        const { profile } = shortcutTarget(q, 'bot', args.bot)
        const valid = () =>
          this.active(row) && target.writable() && target.generations()[profile] === q.generations[profile]
        q.files = await target.prepare(archive, string(args.message), valid)
        if (!valid()) throw Error(check)
      }
      if (!this.active(row)) throw Error(check)
      target.emit({ kind: 'macShortcut', request: q })
    } catch (error) {
      this.fail(
        q.ticket,
        error instanceof Error &&
          [denied, check, 'Finish the current shortcut first.'].includes(error.message)
          ? error.message
          : changed,
      )
    }
  }
  private mutations = new Set<string>()
  private detach(row: Pending, cancel = false) {
    const {
      request: { ticket },
      target,
    } = row
    clearTimeout(row.timer)
    this.pending.delete(ticket)
    if (this.mutations.delete(ticket)) this.busy.delete(target)
    if (cancel && row.dispatched) target.emit({ kind: 'shortcutCancelled', ticket })
  }
  private fail(ticket: string, reason: string) {
    const row = this.pending.get(ticket)
    if (!row) return
    this.detach(row, true)
    void this.answer(ticket, undefined, reason)
  }
  private async answer(ticket: string, result?: ShortcutResult, error?: string) {
    const value = {
      action: 'shortcutResult',
      ticket,
      ...(error ? { error: error.slice(0, 600) } : { result: result ?? {} }),
    }
    try {
      const reply =
        Buffer.byteLength(JSON.stringify(value)) > 256 * 1024
          ? {
              action: 'shortcutResult',
              ticket,
              error: 'The result is too long for Shortcuts. Open it in the app.',
            }
          : value
      await this.native?.(reply)
    } catch {
      /* The native continuation also has an independent deadline. */
    }
  }
  fromWindow(target: ShortcutWindow, q: Request) {
    if (this.closed) return
    if (q.action === 'ready') {
      this.ready.add(target)
      for (const row of this.pending.values()) if (row.target === target) void this.deliver(row)
      return
    }
    if (q.action !== 'reply') return
    const row = this.pending.get(q.ticket)
    if (row?.target !== target || !row.dispatched || !this.active(row)) return
    this.detach(row)
    return this.answer(q.ticket, q.result, q.error)
  }
  invalidateProfile(target: ShortcutWindow, profile: string) {
    for (const [ticket, row] of this.pending) {
      if (row.target !== target || !row.dispatched) continue
      if (Object.hasOwn(row.request.generations, profile)) this.fail(ticket, changed)
    }
  }
  disconnect(target: ShortcutWindow) {
    this.ready.delete(target)
    for (const [ticket, row] of this.pending) if (row.target === target) this.fail(ticket, check)
  }
  close() {
    this.closed = true
    for (const row of this.pending.values()) this.detach(row, true)
    this.received.clear()
    this.ready.clear()
    void this.native?.({ action: 'shortcutClose' }).catch(() => {})
  }
}
