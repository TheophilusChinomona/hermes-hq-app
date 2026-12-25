import { createHash } from 'node:crypto'
import type { GatewayPresence } from '../src/shared/gateways'

const fresh = 60_000
const slowest = 600_000
type Held<B> = {
  release: () => void
  at: number
  fails: number
  signedOut?: boolean
  running?: boolean
  batch?: { key: string; at: number; value: B }
}
type Source = {
  /** Closed gateways that All Gateways Together lists and that may be asked now. */
  wanted(): string[]
  /** Its last answer was dropped, because its account or connection changed. */
  dropped(id: string): boolean
  retain(id: string): () => void
  read(id: string): Promise<GatewayPresence>
  changed(): void
}

/** While All Gateways Together is on, gateways without a window stay connected for the Bots list,
 * as on the iPhone. One roster read a minute covers a whole gateway, and only while a window asks.
 * Everything here lives in memory and goes when the gateway leaves the list. */
export class TogetherRoster<B> {
  private held = new Map<string, Held<B>>()
  private seen = new Map<string, string>()
  constructor(
    private source: Source,
    private now = Date.now,
  ) {}

  has(id: string) {
    return this.held.has(id)
  }

  /** Called when a sharing window asks for the list. Without `ask` it only lets go of what left it. */
  sync(ask = true) {
    const wanted = new Set(this.source.wanted())
    for (const id of [...this.held.keys()]) if (!wanted.has(id)) this.drop(id)
    if (!ask) return
    for (const id of wanted) {
      let held = this.held.get(id)
      if (!held) this.held.set(id, (held = { release: this.source.retain(id), at: 0, fails: 0 }))
      if (this.due(id, held)) void this.read(id, held)
    }
  }

  private due(id: string, held: Held<B>) {
    if (held.running) return false
    if (!held.at || (this.source.dropped(id) && this.now() - held.at > 1000)) return true
    // Only a new sign-in helps a gateway that refused the saved one.
    if (held.signedOut) return false
    return this.now() - held.at >= Math.min(slowest, fresh * 2 ** Math.max(0, held.fails - 1))
  }

  private async read(id: string, held: Held<B>) {
    held.running = true
    held.at = this.now()
    const value = await this.source.read(id).catch((): GatewayPresence => ({ state: 'offline', bots: [] }))
    held.running = false
    held.at = this.now()
    held.fails = value.state === 'online' ? 0 : held.fails + 1
    held.signedOut = value.signedOut
  }

  /** A gateway's list was read or lost. Windows reload only when something in it changed. */
  report(id: string, value: GatewayPresence) {
    const held = this.held.get(id)
    if (!held) return
    held.at = this.now()
    if (value.state === 'online') {
      held.fails = 0
      held.signedOut = undefined
    } else held.batch = undefined
    const mark = createHash('sha256').update(JSON.stringify(value)).digest('base64')
    if (this.seen.get(id) === mark) return
    this.seen.set(id, mark)
    this.source.changed()
  }

  /** Chat titles for a minute, so drawing the list again does not ask the gateway again. */
  async batch(id: string, key: string, read: () => Promise<B>): Promise<B> {
    const held = this.held.get(id)
    const kept = held?.batch
    if (kept?.key === key && this.now() - kept.at < fresh) return kept.value
    const value = await read()
    if (held && this.held.get(id) === held) held.batch = { key, at: this.now(), value }
    return value
  }

  private drop(id: string) {
    const held = this.held.get(id)
    this.held.delete(id)
    this.seen.delete(id)
    held?.release()
  }
}
