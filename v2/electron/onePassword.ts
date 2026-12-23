import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { websiteOrigin } from '../src/shared/vault'
import type { GatewayHttp } from './gatewayHttp'
import { validProfile } from './connection'

const root = '/api/plugins/hermes-hq-push/vault/onepassword'
const name = (v: unknown) => maskSecrets(string(v)).trim().slice(0, 180)
const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0)
const stale = 'This 1Password request changed. Check the current access and try again.'
type Option = { id: string; title: string; detail: string }
type ManagerStatus = {
  supported: boolean
  connected: boolean
  ours: boolean
  password: boolean
  move: boolean
  vaults: string[]
  bots: number
  revision: string
}
type JobState = 'waiting' | 'choose' | 'making' | 'moving' | 'done' | 'failed' | 'found'
export type ManagerJob = {
  ticket: string
  state: JobState
  options: Option[]
  account: string
  privateCount: number
  privateName: string
  moved: number
  total: number
  unmoved: number
  bots: number
  to: string
  revision: string
}
export type ManagerResponse = { status?: ManagerStatus; job?: ManagerJob }
export type ManagerQuery = { profile: string; frame?: string } & (
  | { action: 'status' }
  | { action: 'start'; revision: string; password?: string }
  | { action: 'find'; revision: string; origin: string; password: string }
  | { action: 'disconnect'; revision: string }
  | { action: 'poll' | 'close'; ticket: string }
  | {
      action: 'select'
      ticket: string
      revision: string
      vaults: string[]
      create: boolean
      movePrivate: boolean
    }
  | { action: 'move'; ticket: string; revision: string; item: string }
)
type Active = {
  owner: string
  profile: string
  path: string
  job: string
  expires: number
  move: boolean
  origin?: string
  frame?: string
  approved?: boolean
  review: string
}
function jobView(
  raw: Record<string, unknown>,
  session: Active,
  ticket: string,
  version: (value: unknown) => string,
): ManagerJob {
  const state = string(raw.state) as JobState
  if (
    session.job !== raw.job ||
    !['waiting', 'choose', 'making', 'moving', 'done', 'failed', 'found'].includes(state) ||
    (state === 'choose' && session.move) ||
    (state === 'found' && !session.move)
  )
    throw Error(stale)
  if (session.origin && (raw.site || (session.move && state === 'found'))) {
    const site = string(raw.site).trim().toLowerCase()
    if (!site || new URL(session.origin).hostname !== site) throw Error(stale)
  }
  const list = session.move ? raw.matches : raw.vaults
  const options = Array.isArray(list)
    ? list.flatMap((v) => {
        const row = record(v),
          id = string(row.id)
        if (!id || id.length > 200 || /[\x00-\x1f]/.test(id)) return []
        return [
          {
            id,
            title: name(session.move ? row.title : row.name) || (session.move ? 'Login' : 'Vault'),
            detail: session.move
              ? [name(row.user), name(row.vault)].filter(Boolean).join(' · ')
              : typeof row.items === 'number'
                ? count(row.items) + ' items'
                : '',
          },
        ]
      })
    : []
  const account = name(raw.account),
    privateCount = count(record(raw.private).logins),
    privateName = name(record(raw.private).name) || 'Private'
  return {
    ticket,
    state,
    options,
    account,
    privateCount,
    privateName,
    moved: count(raw.moved),
    total: count(raw.total),
    unmoved: count(raw.unmoved),
    bots: count(raw.saved),
    to: name(raw.moved_to),
    revision: version([session.job, state, options, account, privateCount, privateName]),
  }
}
export class OnePasswordManager {
  private completed = new Map<string, Active>()
  // Only a reviewed, completed gateway operation can stand in for a login.
  // The renderer receives an opaque ticket, never the protocol sentinel.
  consume(ticket: string, profile: string, prompt: { frame: string; origin?: string }) {
    const grant = this.completed.get(ticket)
    if (
      !grant ||
      !grant.frame ||
      grant.frame !== prompt.frame ||
      grant.profile !== profile ||
      grant.owner !== this.owner(profile) ||
      grant.expires <= Date.now() ||
      grant.origin !== prompt.origin ||
      grant.move !== !!prompt.origin
    )
      throw Error(stale)
    this.completed.delete(ticket)
    return grant.move
      ? JSON.stringify({ identifier: '\x1dhermes-hq:moved', password: 'moved' })
      : '\x1dhermes-hq:allowed-in-1password'
  }
  private jobs = new Map<string, Active>()
  private readonly key = randomBytes(32)
  private busy = false
  private epoch = 0
  private version = (value: unknown) =>
    createHmac('sha256', this.key).update(JSON.stringify(value)).digest('hex')
  constructor(
    private http: GatewayHttp,
    private owner: (profile: string) => string | undefined,
    private approve: () => Promise<void>,
    private changed: () => void,
  ) {}
  clear() {
    this.epoch++
    this.jobs.clear()
    this.completed.clear()
  }
  async run(q: ManagerQuery): Promise<ManagerResponse> {
    const { profile } = q
    const identity = this.owner(profile),
      epoch = this.epoch
    if (!identity || !validProfile(profile) || profile === 'all') throw Error('Choose a connected Bot.')
    const check = () => {
      if (identity !== this.owner(profile) || this.epoch !== epoch) throw Error(stale)
    }
    const request = async (path: string, body?: unknown, remove = false) => {
      check()
      const result = await this.http({
        path,
        profile,
        includeDefaultProfile: true,
        method: remove ? 'DELETE' : body !== undefined ? 'POST' : 'GET',
        body,
        timeout: 40000,
      })
      check()
      if (result.ok === false)
        throw Error('1Password did not accept this request. Check the gateway and try again.')
      return result
    }
    const read = async () => {
      const raw = await request(root)
      const status = {
        supported: raw.supported === true,
        connected: raw.connected === true,
        ours: raw.ours === true,
        password: raw.password === true,
        move: raw.move === true,
        vaults: Array.isArray(raw.vaults) ? raw.vaults.map(name).filter(Boolean) : [],
        bots: count(raw.bots),
      }
      return { ...status, revision: this.version([identity, status, name(raw.name)]) }
    }
    if (q.action === 'status') return { status: await read() }
    for (const [ticket, job] of this.jobs) if (job.expires <= Date.now()) this.jobs.delete(ticket)
    const entry = 'ticket' in q ? this.jobs.get(q.ticket) : undefined
    if ('ticket' in q && (!entry || entry.profile !== profile || entry.owner !== identity)) throw Error(stale)
    if (q.action === 'close') {
      this.jobs.delete(q.ticket)
      return {}
    }
    const project = (raw: Record<string, unknown>, session: Active, ticket: string) => {
      const job = jobView(raw, session, ticket, this.version)
      if (job.state === 'done' || job.state === 'failed') {
        this.jobs.delete(ticket)
        if (job.state === 'done' && session.approved && session.frame && !job.unmoved) {
          this.completed.clear()
          this.completed.set(ticket, session)
        }
        this.changed()
      }
      return { job }
    }
    if (q.action === 'poll' && entry) {
      const raw = await request(entry.path)
      if (!this.jobs.has(q.ticket)) throw Error(stale)
      return project(raw, entry, q.ticket)
    }
    if (this.busy) throw Error('Finish the previous 1Password request.')
    this.busy = true
    try {
      if (q.action === 'start' || q.action === 'find' || q.action === 'disconnect') {
        if (q.action === 'disconnect' || q.action === 'find' || q.password !== undefined) await this.approve()
        const status = await read()
        if (!status.supported || status.revision !== q.revision) throw Error(stale)
        if (q.action === 'disconnect') {
          if (!status.connected || !status.ours) throw Error(stale)
          await request(root, undefined, true)
          this.clear()
          this.changed()
          const after = await this.run({ action: 'status', profile })
          if (after.status?.ours) throw Error(stale)
          return after
        }
        if (this.jobs.size) throw Error('Another 1Password request is open on this gateway.')
        const move = q.action === 'find'
        const origin = move ? websiteOrigin(q.origin) : undefined
        if (move && (!origin || !status.move || !status.connected))
          throw Error('Choose the exact website for this login.')
        const password = q.password
        if (
          (password !== undefined &&
            (!status.password || typeof password !== 'string' || !password || password.length > 8192)) ||
          (move && !password)
        )
          throw Error('Check sign-in on the gateway computer.')
        const path = root + (move ? '/move' : '/allow')
        const raw = await request(path, { ...(password ? { password } : {}), ...(origin ? { origin } : {}) })
        const job = string(raw.job)
        if (!/^[a-zA-Z0-9_-]{1,180}$/.test(job)) throw Error(stale)
        const ticket = randomUUID()
        const active = {
          profile,
          owner: identity,
          frame: q.frame,
          path: path + '/' + job,
          job,
          move,
          origin,
          expires: Date.now() + 30 * 60 * 1000,
          review: q.revision,
        }
        const result = project(raw, active, ticket)
        if (!['done', 'failed'].includes(result.job.state)) this.jobs.set(ticket, active)
        return result
      }
      if (!entry || (q.action !== 'move' && q.action !== 'select')) throw Error(stale)
      await this.approve()
      const status = await read()
      const current = jobView(await request(entry.path), entry, q.ticket, this.version)
      if (
        current.revision !== q.revision ||
        status.revision !== entry.review ||
        this.jobs.get(q.ticket) !== entry
      )
        throw Error(stale)
      const offered = new Set(current.options.map((o) => o.id))
      let body
      if (q.action === 'move' && current.state === 'found' && entry.move && offered.has(q.item))
        body = { item: q.item }
      else if (
        q.action === 'select' &&
        current.state === 'choose' &&
        !entry.move &&
        Array.isArray(q.vaults) &&
        q.vaults.every((id) => offered.has(id)) &&
        typeof q.create === 'boolean' &&
        typeof q.movePrivate === 'boolean' &&
        (!q.movePrivate || current.privateCount > 0) &&
        (q.create || q.movePrivate || q.vaults.length)
      )
        body = {
          vaults: [...new Set(q.vaults)],
          create: q.create,
          ...(q.movePrivate ? { move_private: true } : {}),
        }
      else throw Error('Review the current vault selection.')
      const raw = await request(entry.path, body)
      entry.approved = true
      return project(raw.job ? raw : await request(entry.path), entry, q.ticket)
    } finally {
      this.busy = false
    }
  }
}
