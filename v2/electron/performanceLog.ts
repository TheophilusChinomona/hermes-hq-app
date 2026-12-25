import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { GatewayHttpError } from './gatewayHttp'

/** The route in HQ's own add-on. It keeps short fields only, in a folder on the computer that runs Hermes. */
export const performanceRoute = '/api/plugins/hermes-hq-push/logs'
const maxOutbox = 16 * 1024 * 1024
// A gateway that isn't connected keeps a day or so of use, no more.
const maxWaiting = 1024 * 1024
const batchLines = 800
const batchBytes = 256 * 1024
const flushBytes = 16 * 1024
const every = 300_000
const refused = [400, 413, 422]

type Send = (body: Record<string, unknown>) => Promise<unknown>
type Gateway = {
  send?: Send
  /** False while the gateway is read-only: nothing is written to it, this log included. */
  ready?: () => boolean
  quietUntil: number
  buffer: string
  flying: boolean
  failures: number
  batchFailures: number
  notBefore: number
  lastKick: number
  lost: boolean
  /** Asked for while another send was under way. */
  again?: boolean
}

/** One event the add-on accepts: text in parts of 120 characters, at most 16 fields. */
export function performanceEvent(
  kind: string,
  at: number,
  fields: Record<string, string | number | boolean>,
) {
  const out: Record<string, string | number | boolean> = { t: Math.round(at), k: kind, s: 'n' }
  const full = () => Object.keys(out).length - 3 >= 16
  for (const [key, value] of Object.entries(fields)) {
    if (full()) break
    if (typeof value !== 'string') {
      out[key] = value
      continue
    }
    const chars = Array.from(value.replace(/\s*\n\s*/g, ' ⏎ '))
    for (let part = 0; (part === 0 || part * 120 < chars.length) && !full(); part++)
      out[part ? key + (part + 1) : key] = chars.slice(part * 120, part * 120 + 120).join('')
  }
  const line = JSON.stringify(Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1))))
  return Buffer.byteLength(line) <= 2000 ? line : undefined
}

/**
 * Timings and connection events for the owner's own Hermes, in the format of HQ for iPhone. Each gateway has its
 * own outbox, so nothing recorded while using one ever reaches another. Never message text, names or addresses.
 */
export class PerformanceLog {
  private gateways = new Map<string, Gateway>()
  private excluded = new Set<string>()
  private timer?: NodeJS.Timeout
  private device?: string
  constructor(
    private dir: string,
    private app: string,
    public enabled: boolean,
    private now = Date.now,
  ) {}

  private file(kind: 'outbox' | 'sending', gateway: string) {
    return join(
      this.dir,
      kind +
        '-' +
        createHash('sha256')
          .update('gateway:' + gateway)
          .digest('hex')
          .slice(0, 16) +
        '.jsonl',
    )
  }
  private state(gateway: string) {
    let state = this.gateways.get(gateway)
    if (!state) {
      state = {
        buffer: '',
        quietUntil: 0,
        flying: false,
        failures: 0,
        batchFailures: 0,
        notBefore: 0,
        lastKick: this.now(),
        lost: false,
      }
      this.gateways.set(gateway, state)
    }
    return state
  }
  /** A random name for this Mac. Its real one stays here. */
  private deviceName() {
    if (this.device) return this.device
    const path = join(this.dir, 'performance-device')
    let id = ''
    try {
      id = readFileSync(path, 'utf8').trim()
    } catch {
      /* The first send. */
    }
    if (!/^[0-9a-f]{8}$/.test(id)) {
      id = randomBytes(4).toString('hex')
      try {
        writeFileSync(path, id, { mode: 0o600 })
      } catch {
        /* A new name next launch. */
      }
    }
    return (this.device = 'HQN_' + ('Mac_' + process.arch).replace(/\W/g, '_').slice(0, 24) + '-' + id)
  }

  /** How this gateway takes its log, or undefined while it is offline. Its own lists have the new connection first. */
  connect(gateway: string, send?: Send, ready?: () => boolean) {
    const state = this.state(gateway)
    if (send && !state.send) state.quietUntil = this.now() + 15_000
    state.send = send
    state.ready = ready
  }
  /** OpenClaw has nowhere to keep this log, so nothing is recorded for it. */
  exclude(gateway: string) {
    this.excluded.add(gateway)
    this.forget(gateway)
  }
  record(gateway: string, kind: string, fields: Record<string, string | number | boolean>, at = this.now()) {
    if (!this.enabled || this.excluded.has(gateway)) return
    const line = performanceEvent(kind, at, fields)
    if (!line) return
    const state = this.state(gateway)
    state.buffer += line + '\n'
    if (state.buffer.length >= flushBytes) this.flush(gateway)
    else this.timer ??= setTimeout(() => this.flushAll(), 10_000).unref()
    if (this.now() - state.lastKick > every) void this.kick(gateway, 'periodic')
  }
  note(gateway: string, category: string, message: string) {
    this.record(
      gateway,
      'note.' +
        category
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '')
          .slice(0, 30),
      { m: message },
    )
  }
  /** Flags this moment and sends it now, so a slow spell can be found in the log. */
  mark(gateway: string) {
    const id = randomUUID().replaceAll('-', '').slice(0, 12)
    this.record(gateway, 'mark', { by: 'user', id })
    this.state(gateway).notBefore = 0
    void this.kick(gateway, 'mark')
  }

  private flush(gateway: string) {
    const state = this.state(gateway)
    const text = state.buffer
    state.buffer = ''
    if (!text) return
    const path = this.file('outbox', gateway)
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      if (existsSync(path) && statSync(path).size >= (state.send ? maxOutbox : maxWaiting)) state.lost = true
      else appendFileSync(path, text, { mode: 0o600 })
    } catch {
      state.lost = true // A full disk must never interrupt a chat.
    }
  }
  flushAll() {
    clearTimeout(this.timer)
    this.timer = undefined
    for (const gateway of this.gateways.keys()) this.flush(gateway)
  }

  /** Sends what is waiting for one gateway, unless a send is under way or a failed one is being left alone. */
  async kick(gateway: string, reason: string) {
    const state = this.state(gateway)
    state.lastKick = this.now()
    const { send } = state
    if (state.flying && reason === 'mark') state.again = true
    if (!this.enabled || !send || state.flying || state.ready?.() === false || this.now() < state.notBefore)
      return
    if (this.now() < state.quietUntil && reason !== 'mark') return
    this.flush(gateway)
    const outbox = this.file('outbox', gateway)
    const batch = this.file('sending', gateway)
    let lines: string[]
    try {
      if (!existsSync(batch)) {
        if (!existsSync(outbox)) return
        renameSync(outbox, batch)
      }
      lines = readFileSync(batch, 'utf8').split('\n').filter(Boolean)
    } catch {
      return
    }
    state.flying = true
    const lost = state.lost
    state.lost = false
    let start = 0
    let status = 0
    try {
      while (start < lines.length) {
        let end = start
        let bytes = 0
        while (
          end < lines.length &&
          end - start < batchLines &&
          (end === start || bytes + Buffer.byteLength(lines[end]) <= batchBytes)
        )
          bytes += Buffer.byteLength(lines[end++])
        await send({
          device: this.deviceName(),
          lines: lines.slice(start, end),
          app: this.app,
          reason,
          lost: lost && start === 0,
        })
        start = end
      }
    } catch (error) {
      status = error instanceof GatewayHttpError ? error.status || -1 : -1
    } finally {
      state.flying = false
    }
    this.finish(gateway, state, batch, status, start ? lines.slice(start) : undefined)
    if (!state.again) return
    state.again = false
    if (this.gateways.get(gateway) === state) await this.kick(gateway, 'again')
  }
  private finish(gateway: string, state: Gateway, batch: string, status: number, rest?: string[]) {
    const drop = () => rmSync(batch, { force: true })
    // Turned off, or the gateway was removed, while it was on its way.
    if (!this.enabled || this.gateways.get(gateway) !== state) return drop()
    if (!status) {
      state.failures = state.batchFailures = state.notBefore = 0
      return drop()
    }
    if (refused.includes(status)) {
      // Refused for good. Sending it again would hold every later line back.
      state.failures = state.batchFailures = 0
      state.lost = true
      return drop()
    }
    if (rest)
      try {
        writeFileSync(batch, rest.map((line) => line + '\n').join(''), { mode: 0o600 })
      } catch {
        /* It goes again whole. */
      }
    state.failures++
    state.batchFailures = rest ? 1 : state.batchFailures + 1
    // A gateway without the route is asked again after six hours.
    state.notBefore =
      this.now() + (status === 404 ? 6 * 3600_000 : Math.min(1_800_000, 30_000 * 2 ** (state.failures - 1)))
    if (state.batchFailures < 8) return
    state.batchFailures = 0
    state.lost = true
    drop()
  }

  /** Off deletes everything that was waiting. */
  setEnabled(on: boolean) {
    this.enabled = on
    if (on) return
    clearTimeout(this.timer)
    this.timer = undefined
    for (const state of this.gateways.values()) {
      state.buffer = ''
      state.lost = false
    }
    try {
      for (const name of readdirSync(this.dir))
        if (/^(?:outbox|sending)-[0-9a-f]{16}\.jsonl$/.test(name))
          rmSync(join(this.dir, name), { force: true })
    } catch {
      /* Nothing was written yet. */
    }
  }
  /** A removed gateway's log is never sent anywhere else. */
  forget(gateway: string) {
    this.gateways.delete(gateway)
    for (const kind of ['outbox', 'sending'] as const) rmSync(this.file(kind, gateway), { force: true })
  }
}
