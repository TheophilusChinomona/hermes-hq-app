import { record, string } from '../src/shared/identity'
import {
  choiceCommands,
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
  name?: () => string
  scope: string
  generations: () => Record<string, string>
  writable: () => boolean
  /** Whether this window's gateway offers Tasks. */
  tasks?: () => boolean
  emit: (event: ShortcutEvent) => void
  prepare: (path: string, message: string, valid: () => boolean) => Promise<Attachment[]>
}
type Request = ShortcutOps['macShortcut'][0]
type Pending = {
  target: ShortcutWindow
  request: ShortcutRequest
  timer: ReturnType<typeof setTimeout>
  dispatched: boolean
  group?: { ticket: string; remaining: number; choices: NonNullable<ShortcutResult['choices']> }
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
  constructor(
    private select: (foreground: boolean, scope?: string) => ShortcutWindow | undefined,
    private windows?: () => ShortcutWindow[],
    private continued?: (conversation: string) => void,
  ) {}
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
          for (const row of this.pending.values())
            if ((row.group?.ticket ?? row.request.ticket) === item.cancel) this.detach(row, true)
          continue
        }
        if (typeof item.conversation === 'string') {
          try { this.continued?.(item.conversation) } catch { /* A chat that is gone opens nothing. */ }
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
          const command = string(item.command) as ShortcutCommand | 'gateways'
          const args = record(item.args)
          if (command === 'gateways') {
            const open = this.windows?.() ?? []
            const choices = open.map(w => ({
              id: w.scope, name: w.name?.() || 'Local Hermes', detail: w.scope.slice(0, 8),
            }))
            // Siri never asks which gateway. The window used last answers for tasks, or another that has them.
            const recent = open.length ? this.select(false) : undefined
            const able = [...(recent ? [recent] : []), ...open].filter(w => w.tasks?.())
            const preferred = (able.find(w => w.writable()) ?? able[0])?.scope
            void this.answer(ticket, { choices, ...(preferred && { preferred }) })
            continue
          }
          if (!shortcutCommands.includes(command) || this.pending.size >= 64) throw Error(check)
          const listing = choiceCommands.some(name => name === command)
          const scopes = new Set<string>()
          if (args.gateway !== undefined) scopes.add(string(args.gateway))
          for (const kind of ['bot', 'project', 'job']) {
            const ref = args[kind]
            if (ref === undefined) continue
            if (typeof ref !== 'string' || ref.length > 4096) throw Error(changed)
            const entity = JSON.parse(ref)
            if (!Array.isArray(entity) || entity[1] !== kind) throw Error(changed)
            scopes.add(string(entity[0]))
          }
          if (scopes.size > 1 || scopes.has('')) throw Error(changed)
          const [scope] = scopes
          const open = this.windows?.() ?? []
          if (!listing && !scope && open.length > 1) throw Error('Choose a gateway in Shortcuts.')
          const selected = listing && open.length ? open.filter(w => this.ready.has(w)) : []
          if (!selected.length) {
            const target = this.select(navigationCommands.some(name => name === command), scope)
            if (!target || (scope && scope !== target.scope)) throw Error(changed)
            selected.push(target)
          }
          if (selected.length + this.pending.size > 64) throw Error(check)
          const group: Pending['group'] = listing && open.length > 1
            ? { ticket, remaining: selected.length, choices: [] } : undefined
          for (const target of selected) {
            const id = group ? crypto.randomUUID() : ticket
            const request: ShortcutRequest = {
              ticket: id, expires, command, args: listing ? {} : args, scope: target.scope, generations: {},
            }
            const timer = setTimeout(() => this.fail(id, check), expires - Date.now())
            timer.unref()
            const row: Pending = { target, request, timer, dispatched: false, group }
            this.pending.set(id, row)
            if (this.ready.has(target)) void this.deliver(row)
          }
        } catch (error) {
          void this.answer(ticket, undefined, error instanceof Error && error.message === 'Choose a gateway in Shortcuts.'
            ? error.message : changed)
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
        if (typeof archive !== 'string' || (q.command !== 'ask' && q.command !== 'addTask')) throw Error(check)
        const profile = q.command === 'ask' ? shortcutTarget(q, 'bot', args.bot).profile : 'default'
        const valid = () =>
          this.active(row) && target.writable() && target.generations()[profile] === q.generations[profile]
        try { q.files = await target.prepare(archive, string(args.message), valid) } catch (error) {
          // A reminder is still worth keeping when its photos can't be read.
          if (q.command !== 'addTask' || !valid()) throw error
          args.left = Math.max(1, Number(args.left) || 0)
        }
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
    if (row.group) this.collect(row)
    else void this.answer(ticket, undefined, reason)
  }
  private collect(row: Pending, result?: ShortcutResult) {
    const group = row.group!
    const kind = row.request.command === 'bots' ? 'bot' : row.request.command === 'jobs' ? 'job' : 'project'
    // A renderer can only contribute entities belonging to its own account.
    if (Array.isArray(result?.choices)) for (const choice of result.choices.slice(0, 200)) {
      try {
        shortcutTarget(row.request, kind, choice.id)
        if (typeof choice.name === 'string' && typeof choice.detail === 'string')
          group.choices.push({ id: choice.id, name: choice.name, detail: choice.detail })
      } catch { /* Skip stale entries. */ }
    }
    // There is no implicit preferred Bot across multiple accounts.
    if (--group.remaining) return
    const counts = new Map<string, number>()
    for (const { detail } of group.choices) counts.set(detail, (counts.get(detail) ?? 0) + 1)
    for (const choice of group.choices)
      if (counts.get(choice.detail)! > 1) choice.detail += ' · ' + JSON.parse(choice.id)[0].slice(0, 8)
    void this.answer(group.ticket, { choices: group.choices })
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
    if (row.group) return this.collect(row, q.error ? undefined : q.result)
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
