import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { authorizationPage, openAuthorizationPage } from './authorizationPage'
import type { GatewayHttp } from './gatewayHttp'
const root = '/api/plugins/hermes-hq-push/vault/link'
const changed = 'The Link wallet changed or the request expired. Refresh and try again.'
const brands: Record<string, string> = {
  amex: 'Amex',
  american_express: 'Amex',
  visa: 'Visa',
  mastercard: 'Mastercard',
  discover: 'Discover',
  diners: 'Diners',
  diners_club: 'Diners',
  jcb: 'JCB',
  unionpay: 'UnionPay',
}
function status(data: Record<string, unknown>, owner: string, epoch: number, key: Buffer) {
  const authenticated = data.authenticated === true
  const cards =
    authenticated && Array.isArray(data.cards)
      ? data.cards.flatMap((v) => {
          const r = record(v),
            digits = string(r.last4),
            brand = string(r.brand).toLowerCase()
          if (!/^\d{4}$/.test(digits)) return []
          return [
            {
              brand: Object.hasOwn(brands, brand) ? brands[brand] : 'Card',
              digits,
              primary: r.is_default === true,
            },
          ]
        })
      : []
  const result = {
    supported: data.supported === true,
    installed: data.cli_installed === true,
    canInstall: data.can_install === true,
    configured: data.mcp_configured === true,
    plugin: data.plugin_enabled === true,
    authenticated,
    cards,
  }
  const revision = createHmac('sha256', key)
    .update(JSON.stringify([owner, epoch, data.account_id, data.user_id, result,
      Array.isArray(data.cards) && data.cards.map((c) => record(c).id)]))
    .digest('hex')
  return { ...result, revision }
}
function page(url: unknown) {
  const link = authorizationPage(url)
  if ((link.host !== 'link.com' && !link.host.endsWith('.link.com')) ||
      /^(?:\/+activity\/+approve)|%/i.test(new URL(link.url).pathname))
    throw Error('The gateway did not provide a Link website.')
  return link
}
function account(data: Record<string, unknown>) {
  return JSON.stringify([data.authenticated === true, data.account_id, data.user_id])
}
type Job = {
  ticket: string
  state: 'installing' | 'configuring' | 'authorize'
  host?: string
  phrase?: string
  opened?: boolean
}
type Pending = { owner: string; account: string; job: string; login: Job; page?: ReturnType<typeof page>; expires: number }
type Response = { wallet?: ReturnType<typeof status>; job?: Job; message?: string }
type Query =
  | { action: 'status' }
  | { action: 'connect' | 'disconnect' | 'manage'; revision: string }
  | { action: 'poll' | 'close'; ticket: string }
  | { action: 'open'; ticket: string; host: string; phrase: string }
export type LinkOps = { linkWallet: [Query, Response] }
export class LinkWallet {
  private pending?: Pending
  private epoch = 0
  private readonly key = randomBytes(32)
  private busy = false
  constructor(
    private http: GatewayHttp,
    private owner: (profile: string) => string | undefined,
    private open: (url: string) => Promise<void>,
  ) {}
  clear() {
    this.pending = undefined
    this.epoch++
  }
  async run(q: Query): Promise<Response> {
    const profile = 'default'
    const owner = this.owner(profile)
    if (this.pending && (this.pending.owner !== owner || this.pending.expires <= Date.now())) this.clear()
    const epoch = this.epoch
    if (!owner) throw Error('Connect the default Bot to manage Link.')
    const request = async (suffix = '', method: 'GET' | 'DELETE' | 'POST' = 'GET', body?: unknown) => {
      if (this.owner(profile) !== owner || this.epoch !== epoch) throw Error(changed)
      const r = await this.http({ profile, path: root + suffix, method, body, includeDefaultProfile: true })
      if (this.owner(profile) !== owner || this.epoch !== epoch) throw Error(changed)
      if (r.ok === false) throw Error('Link did not confirm this request.')
      return r
    }
    const read = async () => status(await request(), owner, epoch, this.key)
    if (q.action === 'status') return { wallet: await read() }
    if (q.action === 'close') {
      if (this.pending?.login.ticket === q.ticket) this.clear()
      return {}
    }
    if (this.busy) throw Error('Wait for the current Link request.')
    this.busy = true
    try {
      const accept = async (raw: Record<string, unknown>, ticket: string, id: string, subject: string): Promise<Response> => {
        if (raw.job !== id || !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw Error(changed)
        if (this.pending && this.pending.expires <= Date.now()) throw Error(changed)
        const state = raw.state
        if (state === 'done' || state === 'failed') {
          const wallet = await read()
          this.pending = undefined
          return {
            wallet,
            message:
              state === 'done' && wallet.authenticated
                ? 'Link connected.'
                : 'Link has not confirmed the connection. Check the gateway and try again.',
          }
        }
        if (state !== 'installing' && state !== 'configuring' && state !== 'authorize') throw Error(changed)
        const login: Job = { ticket, state }
        const next: Pending = { owner, account: subject, login, job: id, expires: this.pending?.expires ?? Date.now() + 900000 }
        if (state === 'authorize') {
          const phrase = string(raw.phrase).trim()
          if (!phrase || phrase.length > 160 || /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(phrase))
            throw Error('Link returned an invalid approval phrase.')
          next.page = page(raw.verification_url)
          login.host = next.page.host
          login.phrase = phrase
          // The renderer never sees the verification URL. A new destination
          // needs a fresh review even if it repeats the host and phrase.
          if (this.pending?.page?.url !== next.page.url || this.pending.login.phrase !== phrase)
            login.ticket = randomUUID()
          else login.opened = this.pending.login.opened
        }
        this.pending = next
        return { job: login }
      }
      if ('ticket' in q) {
        const pending = this.pending
        if (!pending || pending.login.ticket !== q.ticket || pending.owner !== owner) throw Error(changed)
        if (q.action === 'poll')
          return accept(await request('/connect/' + pending.job), q.ticket, pending.job, pending.account)
        if (q.action === 'open' && pending.page && !pending.login.opened &&
            pending.login.phrase === q.phrase && pending.page.host === q.host) {
          const wallet = await request()
          if (wallet.supported !== true || account(wallet) !== pending.account) {
            this.clear()
            throw Error(changed)
          }
          const current = await request('/connect/' + pending.job)
          if (current.job !== pending.job || current.state !== 'authorize' ||
              string(current.phrase).trim() !== q.phrase || page(current.verification_url).url !== pending.page.url ||
              pending.expires <= Date.now()) throw Error(changed)
          await openAuthorizationPage(pending.page, q.host, this.open)
          if (this.pending !== pending || this.owner(profile) !== owner || this.epoch !== epoch) throw Error(changed)
          pending.login = { ...pending.login, opened: true }
          return { job: pending.login }
        }
        throw Error(changed)
      }
      const raw = await request()
      const current = status(raw, owner, epoch, this.key)
      if (!current.supported || q.revision !== current.revision || this.pending) throw Error(changed)
      if (q.action === 'connect' && (current.installed || current.canInstall) &&
          (!current.authenticated || !current.configured || !current.plugin)) {
        const data = await request('/connect', 'POST', { client_name: 'Hermes Agent' })
        return accept(data, randomUUID(), string(data.job), account(raw))
      }
      if (q.action === 'manage' && current.authenticated) {
        const answer = await request('/add-card', 'POST', {})
        const link = page(answer.url || 'https://app.link.com/settings/payment-methods')
        if (!/^\/settings(?:\/|$)/.test(new URL(link.url).pathname)) throw Error(changed)
        await openAuthorizationPage(link, link.host, this.open)
        if (this.owner(profile) !== owner || this.epoch !== epoch) throw Error(changed)
        return { wallet: current }
      }
      if (q.action === 'disconnect' && current.authenticated) {
        await request('', 'DELETE')
        const wallet = await read()
        if (wallet.authenticated) throw Error('Verify Link sign-out on the gateway computer.')
        return { wallet, message: 'Link disconnected.' }
      }
      throw Error(changed)
    } finally {
      this.busy = false
    }
  }
}
