import { randomUUID } from 'node:crypto'
import { safePresence, withoutWords, type GatewayPresence, type GatewaySection, type BrowseSection } from '../src/shared/gateways'

/** A process-wide lane, shared across sources and operation-specific readers.
 * Keys must include account incarnation, permission set and data kind. No settled cache. */
export class ReadBudget {
  private flights = new Map<string, Promise<unknown>>()
  private pending: (() => void)[] = []
  private active = 0

  read<T>(key: string, read: () => Promise<T>, current: () => boolean = () => true): Promise<T> {
    const prior = this.flights.get(key)
    if (prior) return prior as Promise<T>
    if (this.active >= 4 && this.pending.length >= 32) return Promise.reject(Error('Gateway reads are busy. Try again.'))
    const flight = this.run(read, current).finally(() => {
      if (this.flights.get(key) === flight) this.flights.delete(key)
    })
    this.flights.set(key, flight)
    return flight
  }

  private async run<T>(read: () => Promise<T>, current: () => boolean) {
    if (this.active >= 4) await new Promise<void>(resolve => this.pending.push(resolve))
    else this.active++
    try {
      if (!current()) throw Error('This gateway changed. Refresh and try again.')
      const value = await read()
      if (!current()) throw Error('This gateway changed. Refresh and try again.')
      return value
    } finally {
      const next = this.pending.shift()
      if (next) next()
      else this.active--
    }
  }
}

export type GatewaySource = {
  id: string
  name: string
  engine?: 'openclaw'
  sleeping?: boolean
  generation: string
  permissions: string
  presence?: () => GatewayPresence
  read(): Promise<GatewayPresence>
  close(): void
}
type Entry = { source: GatewaySource; value: GatewayPresence; flight?: Promise<GatewayPresence> }
type Offer = { id: string; profile?: string; sid?: string; stamp: string; expires: number }
type View = { token: string; send: (sections: BrowseSection[]) => void; offers: Map<string, Offer>; sections:BrowseSection[] }
const closed: GatewayPresence = { state: 'closed', bots: [] }
const unavailable = 'This gateway changed. Refresh and try again.'
const stamp = (s: GatewaySource) => JSON.stringify([s.id, s.generation, s.permissions])

/** Main owns accounts, adapters and lifetimes. A view can request only a directory
 * refresh or a previously offered navigation. This is not a generic RPC router. */
export class GatewaySourceBroker {
  private entries = new Map<string, Entry>()
  private views = new Map<number, View>()
  private holds = new Map<string, number>()
  private epochs = new Map<string, number>()
  private scope(source: GatewaySource) { return JSON.stringify([stamp(source), this.epochs.get(source.id) ?? 0]) }
  offline(id: string) {
    this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1)
    const entry = this.entries.get(id)
    const value: GatewayPresence = {state:'offline', bots:[]}
    if (entry) entry.value = value
    this.updated?.(id, value)
    this.publish()
  }
  async reconnected(id: string) {
    await this.entries.get(id)?.flight
    if (this.interested(id)) await this.read(id, false)
  }
  constructor(private sources: () => GatewaySource[], readonly budget = new ReadBudget(), private now = Date.now,
    private updated?: (id:string, value:GatewayPresence) => void) {}

  /** Acquire an operation-specific client for a main-validated conversation.
   * Never look up a replacement after an await: a revoked lease fails closed. */
  conversation<T>(id: string, create: (id: string, check: () => void) => T) {
    const source = this.source(id)
    if (!source || source.sleeping) throw Error(unavailable)
    const generation = this.scope(source)
    let live = true
    const check = () => {
      const current = this.source(id)
      if (!live || !current || this.scope(current) !== generation) throw Error(unavailable)
    }
    const release = this.retain(id)
    let client: T
    try { client = create(source.id, check) } catch (error) { release(); throw error }
    return {
      client,
      generation: randomUUID(),
      check,
      async run<R>(operation: (client: T) => Promise<R>): Promise<R> {
        check()
        const result = await operation(client)
        check()
        return result
      },
      close() { if (live) { live = false; release() } },
    }
  }
  private source(id: string) { return this.sources().find(source => source.id === id) }
  private current(source: GatewaySource) {
    const next = this.source(source.id)
    return !!next && stamp(next) === stamp(source)
  }
  private entry(source: GatewaySource) {
    let entry = this.entries.get(source.id)
    if (!entry || stamp(entry.source) !== stamp(source)) {
      // A replacement may have an old read still draining. Its finally releases
      // only that incarnation, never the replacement's transport.
      if (entry && !entry.flight) entry.source.close()
      entry = { source, value: { state: 'connecting', bots: [] } }
      this.entries.set(source.id, entry)
    }
    return entry
  }
  private interested(id: string) { return this.views.size > 0 || (this.holds.get(id) ?? 0) > 0 }
  private release(id: string, entry: Entry) {
    if (entry.flight || (this.entries.get(id) === entry && this.interested(id))) return
    if (this.entries.get(id) === entry) this.entries.delete(id)
    entry.source.close()
  }
  retain(id: string) {
    this.holds.set(id, (this.holds.get(id) ?? 0) + 1)
    let held = true
    return () => {
      if (!held) return
      held = false
      const count = (this.holds.get(id) ?? 1) - 1
      if (count) this.holds.set(id, count)
      else this.holds.delete(id)
      const entry = this.entries.get(id)
      if (entry) this.release(id, entry)
    }
  }
  ids() { return this.sources().map(source => source.id) }
  /** The last checked answer of a gateway without a window, as it was read. */
  peek(id: string): GatewayPresence | undefined {
    const source = this.source(id), entry = this.entries.get(id)
    return source && !source.presence && entry && stamp(entry.source) === stamp(source) ? entry.value : undefined
  }
  /** A held gateway whose last answer went with its old account or connection. */
  dropped(id: string) {
    const source = this.source(id), entry = this.entries.get(id)
    return !!source && (!entry || (!entry.flight && stamp(entry.source) !== stamp(source)))
  }
  read(id: string, transient = true): Promise<GatewayPresence> {
    const source = this.source(id)
    if (!source) return Promise.resolve(closed)
    if (source.presence) return Promise.resolve(safePresence(source.presence(), true, true))
    const entry = this.entry(source)
    // Legacy picker reads are temporary owners too: closing a Browse view must
    // not cancel a compatible picker read that joined its queued/in-flight work.
    const release = transient ? this.retain(id) : () => {}
    if (entry.flight) return entry.flight.finally(release)
    const incarnation = this.scope(source)
    const current = () => this.current(source) && this.scope(source) === incarnation && this.entries.get(id) === entry && this.interested(id)
    entry.flight = this.budget.read(incarnation + ':directory', async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([source.read(), new Promise<GatewayPresence>((_, reject) => {
          timer = setTimeout(() => { source.close(); reject(Error('Gateway list timed out.')) }, 7500)
        })])
      } finally { clearTimeout(timer) }
    }, current)
      .then(value => current() ? safePresence(value, true, true) : closed)
      .catch(() => ({state:'offline' as const, bots:[]}))
      .then(value => {
        if (current()) {
          entry.value = value
          this.updated?.(id, value)
          this.publish()
        }
        return current() ? value : closed
      }).finally(() => {
        entry.flight = undefined
        this.release(id, entry)
      })
    return entry.flight.finally(release)
  }
  start(window: number, token: string, send: View['send']) {
    if (typeof token !== 'string' || !token || token.length > 128) throw Error(unavailable)
    const previous = this.views.get(window)
    if (previous?.token === token) return this.snapshot(window, token)
    this.views.set(window, { token, send, offers: new Map(), sections:[] })
    // Publish open sources immediately; closed sources settle independently.
    this.publish()
    for (const source of this.sources()) {
      if (!source.presence && !this.entries.has(source.id)) void this.read(source.id, false)
    }
    return this.snapshot(window, token)
  }
  refresh(window: number, token: string) {
    this.view(window, token)
    for (const source of this.sources()) if (!source.presence) void this.read(source.id, false)
    this.publish()
    return this.snapshot(window, token)
  }
  stop(window: number, token?: string) {
    const view = this.views.get(window)
    if (!view || (token !== undefined && view.token !== token)) return
    this.views.delete(window)
    for (const [id, entry] of this.entries) this.release(id, entry)
  }
  changed(id?: string) {
    // Account removal, connection/permission changes and presence replace a
    // section, never append rows or preserve an offline search/counter cache.
    for (const [key, entry] of this.entries) {
      const source = this.source(key)
      if (!source || stamp(source) !== stamp(entry.source) || source.presence) {
        this.entries.delete(key)
        this.release(key, entry)
      }
    }
    this.publish()
    if (this.views.size) for (const source of this.sources()) {
      if (!source.presence && !this.entries.has(source.id) && (id === undefined || id === source.id)) void this.read(source.id, false)
    }
  }
  private view(window: number, token: string) {
    const view = this.views.get(window)
    if (!view || view.token !== token) throw Error(unavailable)
    return view
  }
  /** With last messages, for main only. Main and the picker below strip them for whoever may not show them. */
  sections(): GatewaySection[] {
    return this.sources().map(source => {
      const entry = this.entries.get(source.id)
      const presence = source.presence?.() ?? (entry && stamp(entry.source) === stamp(source) ? entry.value : { state: 'connecting' as const, bots: [] })
      return { id: source.id, name: source.name, ...(source.sleeping ? {sleeping:true} : {}), ...(source.engine ? { engine: source.engine } : {}), ...safePresence(presence, true, true) }
    })
  }
  snapshot(window: number, token: string): BrowseSection[] {
    return this.view(window, token).sections
  }
  private project(window: number, token: string): BrowseSection[] {
    const view = this.view(window, token)
    const targetKey = (value: Pick<Offer, 'id' | 'profile' | 'sid' | 'stamp'>) => JSON.stringify([value.id, value.profile, value.sid, value.stamp])
    const prior = new Map([...view.offers].filter(([,value]) => value.expires > this.now()).map(entry => [targetKey(entry[1]), entry]))
    const offers = new Map<string, Offer>()
    const sections = this.sections().map(withoutWords).map(({hidden: _hidden, ...section}) => {
      const source = this.source(section.id)!
      const offer = (profile?: string, sid?: string) => {
        const scope = this.scope(source)
        // An unchanged presence update must not revoke a row between pointer
        // down and click. Removed rows and changed incarnations are not retained.
        const old = prior.get(targetKey({id:source.id, profile, sid, stamp:scope}))
        const row = old?.[0] ?? randomUUID()
        offers.set(row, old?.[1] ?? { id: source.id, profile, sid, stamp: scope, expires: this.now() + 60_000 })
        return row
      }
      return { ...section, row: offer(), bots: section.bots.map(bot => ({ ...bot, row: offer(bot.profile, bot.attention) })) }
    })
    view.offers = offers
    return sections
  }
  resolve(window: number, token: string, row: string, operation: 'open') {
    const offer = this.view(window, token).offers.get(row)
    const source = offer && this.source(offer.id)
    if (operation !== 'open' || !offer || !source || offer.expires <= this.now() || offer.stamp !== this.scope(source)) throw Error(unavailable)
    if (source.sleeping) throw Error('Manage this gateway in Hermes Cloud.')
    if (offer.profile) {
      const section = this.sections().find(s => s.id === offer.id)
      if (section?.state !== 'online' || !section.bots.some(bot => bot.profile === offer.profile && bot.attention === offer.sid)) throw Error(unavailable)
    }
    return { id: offer.id, ...(offer.profile ? { profile: offer.profile } : {}), ...(offer.sid ? { sid: offer.sid } : {}) }
  }
  private publish() {
    for (const [window, view] of this.views) {
      view.sections = this.project(window, view.token)
      view.send(view.sections)
    }
  }
}
