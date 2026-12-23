import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { GatewayHttp } from './gatewayHttp'
import { authorizationPage, openAuthorizationPage } from './authorizationPage'
import { validProfile } from './connection'

type Card = {
  id: string
  name: string
  connected: boolean
  inherited: boolean
  detail: string
  flow: string
  canDisconnect: boolean
  split: boolean
  version: string
  command: string
  hint: string
  management?: string
}
type Login = {
  ticket: string
  provider: string
  host?: string
  code?: string
  expires: number
  canPaste: boolean
}
type SignInResult = { cards?: Card[]; login?: Login; message?: string }
type Session = {
  login: Login
  owner: string
  profile: string
  id: string
  page?: ReturnType<typeof authorizationPage>
}
export type ProviderQuery = { profile: string } & (
  | { action: 'list' }
  | { action: 'start' | 'sign_out' | 'disconnect' | 'manage'; provider: string; version: string }
  | { action: 'cancel' | 'poll'; ticket: string }
  | { action: 'open'; ticket: string; host: string }
  | { action: 'submit'; ticket: string; code: string }
)
const root = '/api/providers/oauth'
const clean = (v: unknown) => maskSecrets(string(v)).trim().slice(0, 250)
const stale = 'This sign-in changed or expired. Refresh the account list.'
function project(value: unknown, hash: (input: unknown) => string) {
  const item = record(value),
    status = record(item.status)
  const id = string(item.id ?? item.provider)
  if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(id)) return []
  const connected = (item.logged_in ?? item.connected ?? status.logged_in) === true
  const inherited = status.inherited === true || status.inherited_from_default === true
  let page
  try {
    page = authorizationPage(item.connections_url ?? item.docs_url)
  } catch {
    /* optional */
  }
  const flow =
    item.flow === 'pkce' || item.flow === 'device_code'
      ? item.flow
      : item.flow === 'external' && typeof record(item.cli_login).accounts === 'boolean'
        ? 'cli_login'
        : 'external'
  const card = {
    id,
    name: clean(item.name ?? item.label) || id,
    connected,
    inherited,
    detail: clean(item.account ?? status.account_tier ?? item.subtitle ?? item.description),
    flow,
    canDisconnect: connected && !inherited && item.disconnectable === true,
    split: item.split_sign_out === true,
    hint: clean(item.disconnect_hint ?? item.plan_notice),
    command: flow === 'external' ? clean(item.cli_command) : '',
    management: page?.host,
  }
  // Also invalidate a pending review on an account swap with the same display label.
  const version = hash([card, status.sub, status.email, status.account, status.token_preview, page])
  return [{ card: { ...card, version }, sub: string(status.sub), page }]
}
export class ProviderSignIns {
  private sessions = new Map<string, Session>()
  private opening = new Set<string>()
  private readonly key = randomBytes(32)
  private epoch = 0
  private version = (input: unknown) =>
    createHmac('sha256', this.key).update(JSON.stringify(input)).digest('hex')
  constructor(
    private http: GatewayHttp,
    private owner: (profile: string) => string | undefined,
    private open: (url: string) => Promise<void>,
  ) {}
  private cancel(session: Session) {
    this.sessions.delete(session.login.ticket)
    if (this.owner(session.profile) === session.owner)
      return this.http({
        profile: session.profile,
        path: root + '/sessions/' + session.id,
        method: 'DELETE',
        includeDefaultProfile: true,
      })
  }
  clear() {
    this.epoch++
    for (const entry of this.sessions.values()) void this.cancel(entry)?.catch(() => {})
  }
  async run(q: ProviderQuery): Promise<SignInResult> {
    const { profile } = q
    const epoch = this.epoch
    const owner = this.owner(profile)
    if (!validProfile(profile) || profile === 'all' || !owner) throw Error('Choose a connected Bot.')
    const check = () => {
      if (this.epoch !== epoch || this.owner(profile) !== owner) throw Error(stale)
    }
    const route = { profile, includeDefaultProfile: true }
    for (const entry of this.sessions.values())
      if (entry.login.expires <= Date.now()) void this.cancel(entry)?.catch(() => {})
    if ('ticket' in q) {
      const session = this.sessions.get(q.ticket)
      if (!session || session.owner !== owner || session.profile !== profile) throw Error(stale)
      const { login, id } = session
      if (q.action === 'cancel') {
        await this.cancel(session)
        return { message: 'Sign-in cancelled.' }
      }
      if (q.action === 'open' && session.page) {
        await openAuthorizationPage(session.page, q.host, this.open)
        return { login }
      }
      const path = root + '/' + login.provider
      let result
      if (q.action === 'poll') result = await this.http({ ...route, path: path + '/poll/' + id })
      else if (
        q.action === 'submit' &&
        login.canPaste &&
        typeof q.code === 'string' &&
        q.code.trim() &&
        q.code.length <= 8192 &&
        !/[\x00-\x1f]/.test(q.code)
      )
        result = await this.http({
          ...route,
          path: path + '/submit',
          method: 'POST',
          body: { session_id: id, code: q.code.trim() },
        })
      else throw Error('Check the sign-in details.')
      check()
      if (!this.sessions.has(q.ticket) || (result.session_id && result.session_id !== id)) throw Error(stale)
      if (result.status === 'pending') {
        if (result.auth_url) {
          session.page = authorizationPage(result.auth_url)
          login.host = session.page.host
        }
        return { login }
      }
      this.sessions.delete(q.ticket)
      return {
        message:
          result.status === 'approved' || result.status === 'ok' || (!result.status && result.ok === true)
            ? 'Signed in. Account list refreshed.'
            : 'Sign-in ended without approval. Start again to retry.',
      }
    }
    const raw = await this.http({ ...route, path: root })
    check()
    if (!Array.isArray(raw.providers)) throw Error('This gateway does not list sign-ins.')
    const rows = raw.providers.flatMap((item) => project(item, this.version))
    if (q.action === 'list') return { cards: rows.map((row) => row.card) }
    const entry = rows.find((r) => r.card.id === q.provider && r.card.version === q.version)
    if (!entry) throw Error(stale)
    const { card, sub, page } = entry
    const path = root + '/' + card.id
    if (q.action === 'manage' && page) {
      await openAuthorizationPage(page, card.management!, this.open)
      return {}
    }
    if (q.action === 'start' && card.flow !== 'external') {
      const key = JSON.stringify([profile, owner, card.id])
      if (
        this.opening.has(key) ||
        [...this.sessions.values()].some(
          (s) => s.profile === profile && s.owner === owner && s.login.provider === card.id,
        )
      )
        throw Error('A sign-in is already open for this Bot.')
      this.opening.add(key)
      try {
        const r = await this.http({ ...route, path: path + '/start', method: 'POST', body: {} })
        const id = string(r.session_id)
        if (!/^[a-zA-Z0-9_-]{1,256}$/.test(id)) throw Error('Hermes did not start a sign-in.')
        const login: Login = {
          provider: card.id,
          ticket: randomUUID(),
          expires: Date.now() + Math.max(1, Math.min(900, Number(r.expires_in) || 900)) * 1000,
          canPaste: card.flow !== 'device_code',
        }
        const session: Session = { profile, owner, id, login }
        try {
          check()
          const rawURL = r.auth_url || r.verification_uri_complete || r.verification_uri || r.verification_url
          if (rawURL || card.flow !== 'cli_login') {
            session.page = authorizationPage(rawURL)
            login.host = session.page.host
          }
          if (/^[A-Za-z0-9 -]{1,40}$/.test(string(r.user_code))) login.code = string(r.user_code)
          this.sessions.set(login.ticket, session)
          return { login }
        } catch (e) {
          void this.cancel(session)?.catch(() => {})
          throw e
        }
      } finally {
        this.opening.delete(key)
      }
    }
    if (
      (q.action !== 'disconnect' && q.action !== 'sign_out') ||
      !card.canDisconnect ||
      (q.action === 'disconnect' && !card.split)
    )
      throw Error('This Bot cannot remove that sign-in.')
    const query: Record<string, string> = { mode: q.action }
    if (sub) query.sub = sub
    const result = await this.http({ ...route, path, method: 'DELETE', query })
    check()
    if (result.ok !== true || (result.provider && result.provider !== card.id))
      throw Error('Refresh to verify sign-out.')
    return {
      message:
        q.action === 'sign_out'
          ? 'Signed out of Hermes.'
          : result.revoked === true
            ? 'Disconnected and revoked access.'
            : 'Signed out of Hermes. Check access at the provider because revocation was not confirmed.',
    }
  }
}
