import { createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { record, string } from '../src/shared/identity'
import { type Category, type Notice } from '../src/shared/notifications'
import type { GatewaySnapshot } from '../src/shared/gateways'
import { type GatewayHttp } from './gatewayHttp'
import type { RestoredAlert } from './notificationRoutes'
import { PrivateRecord, type SecureCipher } from './privateRecord'

const root = '/api/plugins/hermes-hq-push'
const kinds = { turnDone: 'replies', approval: 'approvals', input: 'questions' } as const
// An add-on names the kinds it can also send to a Mac. An older one sends neither.
const extras = ['outside', 'task'] as const
type Extra = (typeof extras)[number]
const digest = (v: string | Buffer) => createHash('sha256').update(v).digest('hex')
const kid = (key: string) => digest(Buffer.from(key, 'base64')).slice(0, 16)
const bot = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(value)
const macTopics = new Set(['com.hqbot.preview2.mac', 'com.hqbot.desktop'])
export const pushUnavailable = 'This gateway needs a Mac push add-on configured for this app.'
const unavailable = pushUnavailable
const unconfirmed = 'Push registration could not be confirmed. Local alerts are still available.'
const removal = 'The gateway has not confirmed removal. It may still send alerts. Reconnect to try again.'
const allowed = 'Allow notifications for this app in System Settings, then try again.'
const changed = 'The gateway changed. Open Notifications again.'
type Rules = {
  projectNotify?: {profile:string; session:string}[]
  profiles: Record<string, number>
  generations: Record<string, string>
  kinds: Record<keyof typeof kinds, boolean> & Partial<Record<Extra, boolean>>
}
type Subscription = Rules & {
  gateway: string
  scope: string
  topic: string
  device: string
  seal: string
  enabled: boolean
  /** False until the gateway has answered. Older records have none and were confirmed. */
  confirmed?: boolean
  profile: string
  /** The extra kinds this gateway's add-on said it sends to a Mac. */
  carries?: Extra[]
}
export type MacPushStatus = { opened: number; unreadable: number; enabled: boolean; active: boolean; pending: boolean; detail: string; supported?: boolean }
export type PushNative = {
  pushTopic(): string
  pushPermission(ask: boolean): Promise<'unavailable' | 'allowed' | 'ask' | 'denied'>
  observePush(receive: (packet: string) => void): void
  localPush(connected?: string[]): boolean
  register(): Promise<string>
  unregister(): void
}
export type PushContext = Context
type Context = {
  gateway: string
  scope: string
  http: GatewayHttp
  writable: () => boolean
  generation: (profile: string) => string | undefined
  warn: (message: string) => void
  changed?: () => void
}
function valid(value: unknown): value is Subscription[] {
  if (!Array.isArray(value) || value.length > 500) return false
  return value.every(
    (e: Subscription) =>
      e &&
      typeof e.gateway === 'string' &&
      e.gateway.length <= 512 &&
      /^[0-9a-f]{64}$/.test(e.scope) &&
      macTopics.has(e.topic) &&
      bot(e.profile) &&
      typeof e.enabled === 'boolean' &&
      (e.confirmed === undefined || typeof e.confirmed === 'boolean') &&
      /^[0-9a-f-]{36}$/.test(e.device) &&
      typeof e.seal === 'string' &&
      Buffer.from(e.seal, 'base64').length === 32 &&
      e.profiles &&
      e.generations &&
      e.kinds &&
      Object.entries(e.profiles).every(
        ([name, until]) =>
          bot(name) &&
          Number.isSafeInteger(until) &&
          until >= 0 &&
          Object.hasOwn(e.generations, name) &&
          typeof e.generations[name] === 'string',
      ) &&
      Object.keys(kinds).every((k) => typeof record(e.kinds)[k] === 'boolean') &&
      extras.every((k) => ['boolean', 'undefined'].includes(typeof record(e.kinds)[k])) &&
      (e.carries === undefined || (Array.isArray(e.carries) && e.carries.every((k) => extras.includes(k)))),
  )
}
function configuration(state: GatewaySnapshot, context: Context) {
  if (!state.alerts) return
  const profiles: [string, number][] = []
  const generations: [string, string][] = []
  for (const item of state.markers) {
    if (!bot(item.profile) || !Number.isSafeInteger(item.mutedUntil) || item.mutedUntil < 0) continue
    const generation = context.generation(item.profile)
    if (generation === undefined) continue
    profiles.push([item.profile, item.mutedUntil])
    generations.push([item.profile, generation])
  }
  const { notifications, disabledAlerts } = state.alerts
  const known = new Set(profiles.map(([name]) => name))
  const projectNotify = Array.isArray(state.alerts.projectNotify) ? state.alerts.projectNotify
    .filter(row => row && known.has(row.profile) && typeof row.session === 'string' &&
      /^[a-zA-Z0-9_.:@-]{1,200}$/.test(row.session))
    .map(({profile, session}) => ({profile, session})) : []
  const enabled = (c: Category) =>
    notifications === true && Array.isArray(disabledAlerts) && !disabledAlerts.includes(c)
  const own = { turnDone: enabled('replies'), approval: enabled('approvals'), input: enabled('questions') }
  const any = Object.values(own).some(Boolean)
  return {
    profiles: Object.fromEntries(profiles),
    projectNotify,
    generations: Object.fromEntries(generations),
    // The extra kinds join a registration. They never start or keep one alone.
    kinds: { ...own, outside: any && state.alerts.outside !== false, task: any && enabled('tasks') },
  } satisfies Rules
}
/** An outside chat is covered only by an add-on that says it alerts a Mac about them. */
const carried = (entry: Subscription, notice: Notice) =>
  !notice.outside || (!!entry.kinds.outside && !!entry.carries?.includes('outside'))
function decrypt(key: string, seal: Record<string, unknown>) {
  const raw = string(seal.box)
  if (seal.v !== 1 || !raw || raw.length > 6000 || seal.kid !== kid(key)) return
  const box = Buffer.from(raw, 'base64')
  if (box.length <= 28 || box.toString('base64') !== raw) return
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), box.subarray(0, 12))
  cipher.setAAD(Buffer.from('dispatch-push seal v1'))
  cipher.setAuthTag(box.subarray(-16))
  const plain = Buffer.concat([cipher.update(box.subarray(12, -16)), cipher.final()])
  return record(record(JSON.parse(plain.toString('utf8'))).dispatch)
}

// One token per installation, a separate encryption key and opaque device ID per
// gateway. Only the committed opt-in and recovery information survive a restart.
export class MacPush {
  private file: PrivateRecord<Subscription[]>
  private saved?: Subscription[]
  private token?: Promise<string>
  private active = new Map<string, Subscription>()
  private jobs = new Map<string, Promise<unknown>>()
  private counts = new Map<string, {opened: number; unreadable: number}>()
  private clicks = new Set<string>()
  private refreshers = new Map<string, () => void>()
  private topic: string
  constructor(
    path: string,
    cipher: SecureCipher,
    private os: PushNative,
    private scope: (id: string) => string,
    private open: (id: string, route: RestoredAlert) => void,
  ) {
    this.file = new PrivateRecord(join(path, 'mac-push.bin'), cipher, valid)
    this.topic = os.pushTopic()
    if (!macTopics.has(this.topic)) throw Error('This build cannot register for Mac push.')
  }
  private all() {
    return (this.saved ??= this.file.read() ?? [])
  }
  private get(context: Pick<Context, 'gateway' | 'scope'>) {
    return this.all().find(
      (e) => e.gateway === context.gateway && e.scope === context.scope && e.topic === this.topic,
    )
  }
  /** Whether Apple push already announces this for a gateway without a window. */
  delivers(context: Pick<Context, 'gateway' | 'scope'>, notice: Notice) {
    const entry = this.get(context)
    return !!entry?.enabled && entry.confirmed !== false && !!notice.category && carried(entry, notice) && Object.hasOwn(entry.profiles, notice.profile) &&
      Object.entries(kinds).some(([key, name]) => name === notice.category && entry.kinds[key as keyof typeof kinds])
  }
  /** The saved registration of one gateway, without its keys. */
  registration(context: Pick<Context, 'gateway' | 'scope'>) {
    const entry = this.get(context)
    return entry && { enabled: entry.enabled, confirmed: entry.confirmed !== false }
  }
  /** Alerts clicked on this Mac, from every gateway. */
  totals() {
    let opened = 0, unreadable = 0
    for (const counts of this.counts.values()) { opened += counts.opened; unreadable += counts.unreadable }
    return { opened, unreadable }
  }
  private accepts(info: Record<string, unknown>) {
    return info.ok === true && info.seal === true && Array.isArray(info.macPushTopics) &&
      info.macPushTopics.includes(this.topic)
  }
  /** Whether a gateway has an add-on that can alert this app. Shares nothing with it. */
  async supports(http: GatewayHttp, profiles: Record<string, number>) {
    const names = Object.keys(profiles)
    const profile = names.includes('default') ? 'default' : names[0]
    if (!profile) throw Error('Connect to your gateway first.')
    try {
      return this.accepts(await http({ profile, path: root + '/status', timeout: 10000 }))
    } catch (error) {
      // No add-on answers with 404. Another failure says nothing about it.
      if ((error as { status?: number }).status !== 404) throw error
      return false
    }
  }
  private save(entry: Subscription, erase = false) {
    const next = this.all().filter((e) => e.gateway !== entry.gateway)
    if (!erase) next.push(entry)
    if (next.length) this.file.write(next)
    else this.file.clear()
    this.saved = next
    if (erase && !next.length) {
      this.token = undefined
      this.os.unregister()
    }
  }
  private local(gateway: string, active?: Subscription) {
    if (active) this.active.set(gateway, active)
    else this.active.delete(gateway)
    this.os.localPush([...this.active.values()].map((e) => kid(e.seal)))
  }
  private async register() {
    if (!this.token) {
      let timer: ReturnType<typeof setTimeout>
      const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(unconfirmed)), 20000)
        timer.unref()
      })
      const attempt = Promise.race([this.os.register(), limit])
        .then((token) => {
          if (typeof token !== 'string' || !/^[a-f0-9]{64,200}$/i.test(token)) throw Error(unconfirmed)
          return token.toLowerCase()
        })
        .catch(() => {
          if (this.token === attempt) this.token = undefined
          throw Error(unconfirmed)
        })
        .finally(() => clearTimeout(timer))
      this.token = attempt
    }
    return this.token
  }
  private run<T>(gateway: string, job: () => Promise<T>) {
    const pending = (this.jobs.get(gateway) ?? Promise.resolve()).catch(() => {}).then(job)
    this.jobs.set(gateway, pending)
    return pending.finally(() => {
      if (this.jobs.get(gateway) === pending) this.jobs.delete(gateway)
    })
  }
  observe() {
    this.os.observePush((raw) => {
      try {
        this.activate(JSON.parse(raw))
      } catch {
        /* ignore malformed or expired alerts */
      }
    })
  }
  refresh() {
    this.token = undefined
    for (const refresh of this.refreshers.values()) refresh()
  }
  // A sealed wake-up only accelerates the existing authenticated poll.
  // Nothing in a push is a Device Access request or a permission grant.
  deviceGateway(packet: unknown) {
    try {
      const seal = record(record(packet).seal)
      const matches = this.all().filter(e => e.enabled && e.topic === this.topic && kid(e.seal) === seal.kid)
      if (matches.length !== 1) return
      const entry = matches[0]
      if (entry.scope !== this.scope(entry.gateway)) return
      const dispatch = decrypt(entry.seal, seal)
      if (dispatch?.kind === 'device' && dispatch.account === entry.scope && !dispatch.settled)
        return entry.gateway
    } catch { /* Malformed or foreign wake-up. */ }
  }
  // Only an explicit notification click calls this method. Incoming background
  // data and approval payloads can never submit decisions or open arbitrary URLs.
  activate(packet: unknown, now = Date.now()) {
    try {
      const { seal: raw, identifier, at } = record(packet)
      const seal = record(raw)
      if (
        typeof at !== 'number' ||
        !Number.isFinite(at) ||
        at < now - 86400000 ||
        at > now + 60000 ||
        typeof identifier !== 'string' ||
        !identifier ||
        identifier.length > 512 ||
        !string(seal.kid)
      )
        return false
      const matches = this.all().filter(
        (e) => e.enabled && e.topic === this.topic && kid(e.seal) === seal.kid,
      )
      if (matches.length !== 1) return false
      const entry = matches[0]
      if (entry.scope !== this.scope(entry.gateway)) return false
      const counts = this.counts.get(entry.scope) ?? { opened: 0, unreadable: 0 }
      this.counts.set(entry.scope, counts)
      let dispatch: ReturnType<typeof decrypt>
      try { dispatch = decrypt(entry.seal, seal) }
      catch { counts.unreadable++; return false }
      if (!dispatch) counts.unreadable++
      if (!dispatch || dispatch.account !== entry.scope || dispatch.settled) return false
      const profile = string(dispatch.profile),
        sid = string(dispatch.session)
      const kind = string(dispatch.kind) as keyof typeof kinds
      // A task alert names its task, which can have no chat.
      const task = string(dispatch.kind) === 'task' ? string(dispatch.request) : ''
      if (/[\x00-\x1f\x7f]/.test(task) || task.length > 512) return false
      if (
        !(Object.hasOwn(kinds, kind) || (string(dispatch.kind) === 'task' && task)) ||
        !entry.kinds[kind] ||
        (!sid && !task) ||
        sid.length > 2048 ||
        /[\x00-\x1f\x7f]/.test(sid) ||
        !Object.hasOwn(entry.profiles, profile) ||
        (kind === 'turnDone' && entry.projectNotify?.some(m => m.profile === profile && m.session === sid)) ||
        (kind === 'turnDone' && entry.profiles[profile] > now)
      )
        return false
      const id = digest(string(seal.box))
      if (this.clicks.has(id)) return false
      this.clicks.add(id)
      if (this.clicks.size > 256) this.clicks.delete(this.clicks.values().next().value!)
      counts.opened++
      this.open(entry.gateway, {
        profile,
        ...(task ? { task, category: 'tasks' } : { sid, category: kinds[kind] }),
        generation: entry.generations[profile],
      })
      return true
    } catch {
      return false
    }
  }
  private async remove(entry: Subscription, http: GatewayHttp) {
    this.local(entry.gateway)
    this.save({ ...entry, enabled: false })
    try {
      if (entry.scope !== this.scope(entry.gateway)) throw Error()
      const result = await http({
        profile: entry.profile,
        path: root + '/devices/' + entry.device,
        method: 'DELETE',
        timeout: 10000,
      })
      if (result.ok !== true) throw Error()
      this.save(entry, true)
    } catch {
      throw Error(removal)
    }
  }
  forget(gateway: string, http: GatewayHttp) {
    return this.run(gateway, async () => {
      const entry = this.get({ gateway, scope: this.scope(gateway) })
      if (!entry) return true
      try {
        await this.remove(entry, http)
        return true
      } catch {
        this.save(entry, true)
        return false
      }
    })
  }
  bind(context: Context) {
    const { gateway, scope, http } = context
    let disposed = false
    let online = false
    let preferences: Rules | undefined
    let alerts = false
    let error = ''
    let signature = ''
    const check = () => {
      if (disposed || scope !== this.scope(gateway)) throw Error(changed)
    }
    const state = (): MacPushStatus => {
      check()
      const entry = this.get(context)
      return {
        ...(this.counts.get(scope) ?? { opened: 0, unreadable: 0 }),
        enabled: !!entry?.enabled,
        active: this.active.get(gateway)?.scope === scope,
        pending: entry?.enabled === false,
        detail: error || (entry?.enabled === false ? removal : ''),
      }
    }
    const sync = async (intent?: boolean) => {
      check()
      const before = this.get(context)
      const rules = preferences
      if (intent === false || (intent === undefined && before && (!alerts || !before.enabled))) {
        if (before) await this.remove(before, http)
        return
      }
      if (intent === undefined && !before) return
      if (!online || !rules) throw Error('Connect to your gateway first.')
      if (!Object.keys(rules.profiles).length) {
        if (before && intent === undefined) return this.remove(before, http)
        throw Error('Connect to your gateway first.')
      }
      if (!alerts || (!before && !Object.keys(kinds).some((kind) => rules.kinds[kind as keyof typeof kinds])))
        throw Error('Enable reply, approval or question alerts first.')
      const profile = Object.hasOwn(rules.profiles, 'default') ? 'default' : Object.keys(rules.profiles)[0]
      const verify = () => {
        check()
        if (!online || !context.writable() || preferences !== rules || !alerts) throw Error(changed)
      }
      verify()
      const info = await http({ profile, path: root + '/status', timeout: 10000 }).catch((error) => {
        throw (error as { status?: number }).status === 404 ? Error(unavailable) : error
      })
      verify()
      if (!this.accepts(info)) throw Error(unavailable)
      if (rules.projectNotify?.length && (info.macProjectNotify !== true || rules.projectNotify.length > 2000)) {
        // An old add-on ignores unknown fields. Remove the stale subscription
        // instead of leaving it active with the previous, louder rules.
        if (before) await this.remove(before, http)
        throw Error(unavailable)
      }
      const permission = await this.os.pushPermission(intent === true)
      verify()
      if (permission !== 'allowed') throw Error(allowed)
      const token = await this.register()
      verify()
      const entry: Subscription = {
        ...rules,
        profile,
        gateway,
        scope,
        topic: this.topic,
        device: before?.device ?? randomUUID(),
        // A re-created handle must never inherit a delivered alert for the
        // previous Bot. Retire the old key whenever roster ownership changes.
        seal:
          before?.enabled && isDeepStrictEqual(before.generations, rules.generations)
            ? before.seal
            : randomBytes(32).toString('base64'),
        enabled: true,
        confirmed: before?.enabled ? before.confirmed !== false : false,
        carries: Array.isArray(info.macKinds) ? extras.filter((kind) => (info.macKinds as unknown[]).includes(kind)) : [],
      }
      // Persist before PUT. If the connection drops after the gateway writes,
      // retry or removal always addresses the same registration.
      this.save(entry)
      const result = await http({
        profile,
        path: root + '/devices/' + entry.device,
        method: 'PUT',
        timeout: 10000,
        body: {
          token,
          topic: this.topic,
          environment: 'production',
          profile: '*',
          account: scope,
          seal: entry.seal,
          previews: false,
          macProfiles: rules.profiles,
          projectNotify: rules.projectNotify,
          kinds: rules.kinds,
        },
      })
      verify()
      if (result.ok !== true) throw Error(unconfirmed)
      entry.confirmed = true
      this.save(entry)
      this.local(gateway, entry)
    }
    const update = (intent?: boolean) =>
      this.run(gateway, async () => {
        try {
          await sync(intent)
          error = ''
        } catch (e) {
          if (disposed) return
          this.local(gateway)
          const why = e instanceof Error ? e.message : ''
          error = [
            allowed,
            unavailable,
            unconfirmed,
            changed,
            removal,
            'Connect to your gateway first.',
            'Enable reply, approval or question alerts first.',
          ].includes(why)
            ? why
            : unconfirmed
          if (intent === undefined) context.warn(error)
        } finally {
          if (!disposed) context.changed?.()
        }
      })
    const refresh = () => {
      if (!disposed && online) void update()
    }
    this.refreshers.set(gateway, refresh)
    return {
      state,
      /** Ask before sharing a token whether this gateway can use one. */
      check: async (): Promise<MacPushStatus> => {
        check()
        if (!online || !preferences) throw Error('Connect to your gateway first.')
        const supported = await this.supports(http, preferences.profiles)
        return { ...state(), supported }
      },
      set: async (enabled: boolean) => {
        if (typeof enabled !== 'boolean') throw Error(changed)
        await update(enabled)
        return state()
      },
      presence: (snapshot: GatewaySnapshot) => {
        if (disposed || !snapshot.alerts) return
        const current = configuration(snapshot, context)
        const connected = snapshot.state === 'online'
        const next = JSON.stringify([connected, snapshot.alerts.notifications, current])
        if (next === signature) return
        signature = next
        online = connected
        preferences = current
        alerts = snapshot.alerts.notifications === true
        if (!online) {
          this.local(gateway)
          context.changed?.()
        }
        if (online || !alerts) void update()
      },
      covers: (notice: Notice) => {
        const entry = this.active.get(gateway)
        if (
          !entry ||
          entry.scope !== scope ||
          notice.test ||
          // A call, a browser or an update waits on this Mac. The gateway knows nothing to push.
          notice.open ||
          !notice.category ||
          !notice.sid ||
          this.os.localPush()
        )
          return false
        return (
          carried(entry, notice) &&
          Object.hasOwn(entry.profiles, notice.profile) &&
          entry.profiles[notice.profile] <= Date.now() &&
          Object.entries(kinds).some(
            ([key, name]) => notice.category === name && entry.kinds[key as keyof typeof kinds],
          )
        )
      },
      dispose: () => {
        disposed = true
        if (this.refreshers.get(gateway) === refresh) {
          this.local(gateway)
          this.refreshers.delete(gateway)
        }
      },
    }
  }
}
