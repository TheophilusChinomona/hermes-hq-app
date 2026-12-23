import { createHash, randomUUID } from 'node:crypto'
import type { ClawField, ClawGroup, ClawRow, ClawAction } from '../../src/shared/clawTools'
import { cleanField, safe, type Data, type Values } from './fields'

export type Grant = 'read' | 'write' | 'admin' | 'approvals' | 'questions' | 'talk' | 'pairing'
export type ClawWire = {
  epoch: string
  scopes?: string[]
  controlUi?: string
  recentEvents?: () => {name:string; at:number}[]
  session?: string
  sideChats?: import('../clawSide').ClawSideChats
  sessionBusy?: (key: string) => boolean
  changedAgent?: () => void
  busyAgent?: (id: string) => boolean
  changedSession?: (key: string, action: 'metadata' | 'history' | 'delete' | 'new') => void
  progress?: (message: string) => void
  listen?: (receive: (name: string, payload: Data) => void) => () => void
  invalidate?: (page: string) => void
  supports: (method: string) => boolean
  allows: (grant: Grant, method: string) => boolean
  request: (method: string, params: Data, timeout?: number) => Promise<Data>
  valid: () => boolean
}
export type Screen = { title: string; draw: (page: Page) => Promise<void> | void }
export type Completed = { notice: string; next?: Screen | 'back'; replace?: boolean }
export type CodeWindow = { closed: Promise<void>; dismiss: () => void }
export type AskSession = { id: string; label: string; started: number }
export type Surface = {
  view: import('../../src/shared/clawLive').LiveView
  handle: (event: import('../../src/shared/clawLive').LiveAction) => Promise<void> | void
}
export type HostOps = {
  terminalFiles?: () => Promise<{ name: string; data: Buffer }[]>
  fingerprint?: () => string | undefined
  activity?: (page: string, kind?: Surface['view']['kind']) => void
  live?: (packet: import('../../src/shared/clawLive').LivePacket) => void
  workspace?: { read: () => Record<string, Values> | undefined; save: (a: Record<string, Values>) => void }
  ask?: { read: () => AskSession[] | undefined; save: (a: AskSession[]) => void }
  chat?: (profile: string, sid: string) => void
  widget?: (view: import('./widget').WidgetView) => Promise<void>
  download?: (url: string, signal: AbortSignal) => Promise<Buffer>
  media?: (path: string, signal: AbortSignal) => Promise<Buffer>
  save?: (filename: string, data: Buffer, valid: () => boolean) => Promise<boolean>
  picture?: (title: string, data: Buffer) => Promise<void>
  qr?: (title: string, source: string) => Promise<CodeWindow>
  nostr?: (accountId: string, fields: Data | undefined, signal: AbortSignal) => Promise<Data>
  approve: () => Promise<void>
  confirmExternal?: (url: string, host: string) => Promise<boolean>
  copy?: (value: string) => Promise<void>
  open: (url: string) => Promise<void>
  reveal?: (title: string, detail: string, qr?: string) => Promise<void>
  avatar?: () => Promise<string | undefined>
  deviceId?: () => string
  gateway?: () => string
  view?: (url: string, title: string, portal?: boolean) => Promise<void>
  html?: (source: string, title: string) => Promise<void>
  clear?: () => void
}
type Finish = (v: Values) => Promise<Completed | string>
export type Edit = {
  kind: 'edit'
  method: string
  grant: Grant
  reason: string
  danger?: boolean
  stoppable?: boolean
  sensitive?: boolean | ((v: Values) => boolean)
  summarize?: (v: Values) => [string, string][]
  complete: Finish
  validate?: (v: Values) => void
}
type Visit = { kind: 'visit'; next: (v: Values) => Screen }
export type Control = { view: ClawAction; op: Edit | Visit }
export type Choice = ClawAction | undefined | false
export const screen = (title: string, draw: Screen['draw']): Screen => ({ title, draw })
export const row = (title: string, detail?: string, ...actions: Choice[]): ClawRow => ({
  title: safe(title, 500) || 'Details',
  detail: safe(detail, 8000),
  actions: actions.filter((a): a is ClawAction => !!a),
})
export const body = (title: string, content: string, ...actions: Choice[]): ClawRow => ({
  ...row(title, '', ...actions),
  body: safe(content, 160000),
})
export const expired =
  'The gateway, account or selection changed. Refresh this view and review the action again.'
// Stop, Reject and Take over stay in view. These remove something for good.
const destructive = /^(?!Delete without)(Delete|Remove|Revoke|Uninstall|Destroy|Forget|Clear|Log out|Disconnect)\b/
const forbidden = (method: string, params: Data) =>
  method === 'gateway.stop.request' ||
  method.startsWith('gateway.suspend.') ||
  method.startsWith('push.web.') ||
  (method === 'environments.destroy' && params.force === true)
export class Page {
  readonly id = randomUUID()
  live?: Surface
  send(data: import('../../src/shared/clawLive').LiveData) {
    if (!this.signal.aborted && this.live && this.wire.valid() && this.writable())
      this.host.live?.({ page: this.id, data })
  }
  bind(surface: Surface) {
    if (this.live || this.signal.aborted || !this.wire.valid() || !this.writable()) throw Error(expired)
    this.live = surface
    this.host.activity?.(this.id, surface.view.kind)
    const off = this.wire.listen?.((name) => {
      if (name === 'connection.closed') {
        this.host.live?.({
          page: this.id,
          data: {
            kind: 'status',
            phase: 'ended',
            message: 'Gateway disconnected. Return to Live workspace to reconnect.',
          },
        })
        this.dispose()
      }
    })
    this.signal.addEventListener(
      'abort',
      () => {
        off?.()
        this.host.activity?.(this.id)
      },
      { once: true },
    )
  }
  private lifetime = new AbortController()
  get signal() {
    return this.lifetime.signal
  }
  dispose() {
    this.lifetime.abort()
  }
  stopRequested = false
  refreshAfter?: number
  readonly events = new Set<string>()
  watch(...events: string[]) {
    for (const name of events) this.events.add(name)
    this.refreshAfter ??= 15000
  }
  observe(id: string) {
    if (!this.events.size || !this.wire.listen || !this.wire.invalidate || this.signal.aborted) return
    const stop = this.wire.listen((name) => {
      if (this.events.has(name) && this.wire.valid()) this.wire.invalidate?.(id)
    })
    this.signal.addEventListener('abort', stop, { once: true })
  }
  readonly groups: ClawGroup[] = []
  readonly controls = new Map<string, Control>()
  private errors: string[] = []
  constructor(
    readonly profile: string,
    readonly wire: ClawWire,
    readonly host: HostOps,
    readonly writable: () => boolean,
    readonly samples = new Map<string, { label: string; value: number }[]>(),
  ) {}
  group(title: string, items: (ClawRow | undefined | false)[]) {
    const rows = items.filter((r): r is ClawRow => !!r)
    if (rows.length) this.groups.push({ title: safe(title), rows })
  }
  lane(board: string, target: string, title: string, rows: ClawRow[], detail?: string) {
    const scope = createHash('sha256')
      .update(JSON.stringify([this.host.gateway?.(), this.profile, board]))
      .digest('hex')
      .slice(0, 32)
    if (!target || safe(target) !== target) throw Error('Invalid column identifier.')
    this.groups.push({ title: safe(title), rows, lane: { scope, target, detail: safe(detail) } })
  }
  async part(title: string, run: () => Promise<void>) {
    try {
      await run()
    } catch (e) {
      if (this.signal.aborted || !this.wire.valid()) throw Error(expired)
      this.errors.push(safe(title) + ' · ' + (e instanceof Error ? safe(e.message, 240) : 'Unavailable'))
    }
  }
  finish() {
    if (this.errors.length)
      this.group(
        'Needs attention',
        this.errors.map((message) => row(message)),
      )
    if (!this.groups.length && !this.live)
      this.group('OpenClaw', [
        row('No available items', 'Check the connected gateway’s features and device permissions.'),
      ])
    return this.groups
  }
  can(method: string, grant: Grant = 'read') {
    return (
      this.wire.supports(method) && this.wire.allows(grant, method) && (grant === 'read' || this.writable())
    )
  }
  assert(method: string, grant: Grant) {
    if (this.signal.aborted || !this.wire.valid()) throw Error(expired)
    if (!this.wire.supports(method)) throw Error('The connected gateway does not offer this feature.')
    if (!this.can(method, grant))
      throw Error(
        grant === 'admin'
          ? 'Sign in to this gateway with management access.'
          : 'This device does not have permission for this action.',
      )
  }
  async call(method: string, params: Data = {}, grant: Grant = 'read', timeout = 20000) {
    if (forbidden(method, params)) throw Error('This operation is unavailable in HQ Bot.')
    this.assert(method, grant)
    const result = await this.wire.request(method, params, timeout)
    if (this.signal.aborted || !this.wire.valid()) throw Error(expired)
    if ((result.ok === false && method !== 'health') || result.applied === false)
      throw Error('OpenClaw did not confirm the request. Refresh to check the current state.')
    return result
  }
  async optional(method: string, params: Data = {}, grant: Grant = 'read') {
    if (!this.can(method, grant)) return
    return this.call(method, params, grant)
  }
  private control(label: string, fields: ClawField[], op: Edit | Visit, hint?: string): ClawAction {
    const id = randomUUID()
    const view = {
      label: safe(label),
      fields: fields.map(cleanField),
      id,
      hint: safe(hint),
      edit: op.kind === 'edit',
      danger: op.kind === 'edit' && op.danger && !/^Enable\b/.test(label),
      tucked: op.kind === 'edit' && op.danger && destructive.test(label),
    }
    this.controls.set(id, { view, op })
    return view
  }
  link(label: string, next: Screen | ((v: Values) => Screen), fields: ClawField[] = [], hint?: string) {
    return this.control(
      label,
      fields,
      { kind: 'visit', next: typeof next === 'function' ? next : () => next },
      hint,
    )
  }
  edit(
    label: string,
    method: string,
    fields: ClawField[],
    reason: string,
    complete: Finish,
    options: {
      grant?: Grant
      danger?: boolean
      stoppable?: boolean
      sensitive?: boolean | ((v: Values) => boolean)
      summarize?: (v: Values) => [string, string][]
      validate?: (v: Values) => void
      hint?: string
    } = {},
  ) {
    const grant = options.grant ?? 'admin'
    if (!this.can(method, grant)) return
    return this.control(
      label,
      fields,
      {
        kind: 'edit',
        ...options,
        method,
        grant,
        reason: safe(reason),
        complete,
        sensitive:
          options.danger ||
          fields.some((f) => f.kind === 'secret' || f.private) ||
          options.sensitive === true
            ? true
            : typeof options.sensitive === 'function'
              ? options.sensitive
              : false,
      },
      options.hint,
    )
  }
  // Short form for a single gateway change. All parameters are built by a named native workflow.
  operation(
    label: string,
    method: string,
    fields: ClawField[],
    reason: string,
    params: Data | ((v: Values) => Data),
    options: NonNullable<Parameters<Page['edit']>[5]> & {
      done?: string | ((data: Data) => Completed | string)
      timeout?: number
    } = {},
  ) {
    const build = (v: Values) => (typeof params === 'function' ? params(v) : params)
    return this.edit(
      label,
      method,
      fields,
      reason,
      async (v) => {
        const response = await this.call(method, build(v), options.grant ?? 'admin', options.timeout ?? 35000)
        if (typeof options.done === 'function') return options.done(response)
        return options.done || 'OpenClaw confirmed the request.'
      },
      {
        ...options,
        validate: (v) => {
          options.validate?.(v)
          build(v)
        },
      },
    )
  }
}
