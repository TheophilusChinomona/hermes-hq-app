import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { noPayments, paymentsAvailable } from '../src/shared/payments'
import type { GatewayHttp } from './gatewayHttp'
import { authorizationPage, openAuthorizationPage } from './authorizationPage'
import { maskSecrets } from '../src/shared/maskSecrets'
import { validProfile } from './connection'
import { mcpCallback } from './mcpCallback'
export type McpAccount = {
  name: string
  host: string
  oauth: boolean
  enabled: boolean
  authenticated: boolean
  unavailable: boolean
  shop: boolean
  configurable: boolean
  binding: string
}
type Index = { servers: McpAccount[]; revision: string }
type SignIn = { ticket: string; host: string; server: string; opened?: boolean }
export type AccountQuery = { profile: string } & (
  | { action: 'list' }
  | { action: 'configuration'; name: string }
  | { action: 'logs'; name: string }
  | { action: 'shop'; revision: string }
  | { action: 'start' | 'enable' | 'disable' | 'removeShop'; name: string; revision: string }
  | { action: 'open'; ticket: string; host: string }
  | { action: 'poll' | 'cancel'; ticket: string }
)
type Response = { content?: string; index?: Index; login?: SignIn; message?: string }
export type McpAccountOps = { mcpAccounts: [AccountQuery, Response] }
export type ServiceRpc = (
  profile: string,
  method: string,
  body: Record<string, unknown>,
  timeout?: number,
) => Promise<unknown>
type Flow = {
  id: string
  profile: string
  owner: string
  login: SignIn
  page: ReturnType<typeof authorizationPage>
  listener: Awaited<ReturnType<typeof mcpCallback>>
  timer: NodeJS.Timeout
  expires: number
  binding: string
  busy?: boolean
  wasSignedIn: boolean
  declined?: boolean
  callback?: Promise<boolean>
  approved?: boolean
}
const stale = 'The connector or sign-in changed. Refresh before continuing.'
const shopConfig = {
  url: 'https://mcp.shop.com/',
  auth: 'oauth',
  protocol: 'stateless',
  oauth: { client_id: '5c733ab2-1903-400a-891e-7ba20c09e2a3', scope: 'personal_agent', redirect_port: 12345 },
  enabled: true,
}
export function maskedConnector(value: unknown) {
  // Only display known non-secret scalar settings. Even command arguments and URL paths may carry keys.
  const entry = record(value)
  const url = URL.parse(string(entry.url))
  const output: Record<string, unknown> = {}
  for (const key of ['enabled', 'timeout', 'connect_timeout', 'startup_timeout', 'request_timeout', 'verify_ssl'])
    if (typeof entry[key] === 'boolean' || typeof entry[key] === 'number') output[key] = entry[key]
  for (const key of ['transport', 'protocol', 'auth'])
    if (['stdio', 'sse', 'http', 'streamable_http', 'stateless', 'oauth', 'bearer', 'none'].includes(string(entry[key])))
      output[key] = entry[key]
  if (url && ['https:', 'http:'].includes(url.protocol)) output.url = url.origin + '/…'
  for (const key of ['command', 'args', 'cwd', 'env', 'headers', 'oauth', 'tools'])
    if (Object.hasOwn(entry, key)) output[key] = '[hidden]'
  return JSON.stringify(output, null, 2)
}
export function connectorLines(raw: unknown, name: string, stdio: boolean) {
  if (!Array.isArray(raw)) return
  let found = false, active = false
  const lines: string[] = []
  const pattern = new RegExp('(^|[^\\w.:-])' + name.replace(/\./g, '\\.') + '([^\\w.:-]|$)', 'i')
  for (const value of raw.slice(-500)) {
    const line = string(value)
    const marker = /^=+ starting MCP server '(.+)' =+$/.exec(line.trim())
    if (stdio && marker) {
      active = marker[1] === name
      if (active) { found = true; lines.length = 0 }
    } else if (stdio ? active : pattern.test(line)) lines.push(line)
  }
  if (stdio && !found) return
  return maskSecrets(lines.join('\n')).split('\n').map(line =>
    /(?:passw|secret|token|authorization|cookie|credential|api[-_ ]?key|private key|bearer|https?:\/\/|[a-z0-9_=-]{32,})/i.test(line)
      ? '[private line]' : line.slice(0, 2000)).join('\n')
}

export class McpAccounts {
  private active?: Flow
  private busy = false
  private epoch = 0
  private readonly key = randomBytes(32)
  constructor(
    private rpc: ServiceRpc,
    private http: GatewayHttp,
    private owner: (profile: string) => string | undefined,
    private open: (url: string) => Promise<void>,
  ) {}
  private async end(f: Flow, cancel: boolean) {
    if (this.active === f) this.active = undefined
    f.listener.close()
    clearTimeout(f.timer)
    if (cancel && this.owner(f.profile) === f.owner)
      await this.rpc(
        f.profile,
        'mcp.servers.oauth.cancel',
        { profile: f.profile, name: f.login.server, session_id: f.id },
        10000,
      ).catch(() => {})
  }
  clear() {
    this.epoch++
    if (this.active) void this.end(this.active, true)
  }
  async run(q: AccountQuery): Promise<Response> {
    const { profile } = q
    // macOS may wake with the listener still live before its timer fires.
    if (this.active && (this.owner(this.active.profile) !== this.active.owner ||
        this.active.expires <= Date.now())) this.clear()
    const identity = this.owner(profile),
      epoch = this.epoch
    if (!validProfile(profile) || profile === 'all' || !identity) throw Error('Choose a connected Bot.')
    const check = () => {
      if (identity !== this.owner(profile) || epoch !== this.epoch) throw Error(stale)
    }
    const revision = (value: unknown) => createHmac('sha256', this.key)
      .update(JSON.stringify([identity, profile, epoch, value])).digest('hex')
    const call = async (method: string, payload: Record<string, unknown> = {}) => {
      check()
      const r = record(
        await this.rpc(profile, 'mcp.servers.' + method, { ...payload, profile }, 35000).catch(() => {
          throw Error('Hermes could not complete this connector request. Check the server and try again.')
        }),
      )
      check()
      if (r.ok === false && method !== 'oauth.poll') throw Error('The connector declined the request.')
      return r
    }
    const list = async (): Promise<Index> => {
      const data = await call('list')
      if (!Array.isArray(data.servers)) throw Error('This gateway does not list connector accounts.')
      const names = new Set<string>()
      const servers = data.servers.flatMap((v) => {
        const r = record(v),
          name = string(r.name)
        if (!/^[\w][\w.:-]*(?:\/[\w][\w.:-]*)*$/.test(name) || name.length > 200) return []
        if (names.has(name)) throw Error('Review the duplicate connector names in MCP servers.')
        names.add(name)
        const url = URL.parse(string(r.url))
        const valid =
          !!url &&
          !url.username &&
          !url.password &&
          (url.protocol === 'https:' ||
            (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
        const shop = valid && /^https:\/\/mcp\.shop\.com\/?$/i.test(string(r.url))
        // The registry can report new tools and a new connection status
        // after approval. Those observations are not connector settings.
        const { oauth_tokens_present: _presence, status: _status, tools: _tools, error: _error, ...configuration } = r
        return [
          {
            name,
            binding: revision(configuration),
            host: valid ? url.host : '',
            shop,
            oauth: valid && (r.auth === 'oauth' || (!r.auth && !Object.keys(record(r.headers)).length)),
            enabled: r.enabled !== false,
            authenticated: r.oauth_tokens_present === true,
            unavailable: /^(failed|error|disconnected)$/i.test(string(r.status)),
            configurable: r.source === 'config',
          },
        ]
      })
      return {
        servers,
        revision: revision(data.servers),
      }
    }
    if (q.action === 'list') return { index: await list() }
    if (q.action === 'configuration' || q.action === 'logs') {
      const server = (await list()).servers.find(s => s.name === q.name)
      if (!server) throw Error(stale)
      const base = { profile, includeDefaultProfile: true, current: () => identity === this.owner(profile) && epoch === this.epoch }
      if (q.action === 'configuration') {
        if (!server.configurable) return { content: 'Managed by a plugin.' }
        const data = await this.http({ ...base, path: '/api/config' })
        check()
        const entries = record(data.mcp_servers)
        if (!Object.hasOwn(entries, server.name)) throw Error(stale)
        return { content: maskedConnector(entries[server.name]) }
      }
      const logs = async (file: string, query: Record<string, string>) => {
        check()
        const data = await this.http({ ...base, path: '/api/logs', query: { file, ...query } })
        check()
        return connectorLines(data.lines, server.name, file === 'mcp')
      }
      const section = server.host ? undefined : await logs('mcp', { lines: '500' }).catch(() => undefined)
      const content = section ?? await logs('agent', { lines: '300', search: server.name })
      if (content == null) throw Error('Connector logs are unavailable on this gateway.')
      return { content: content || 'No recent entries for this connector.' }
    }
    if (q.action === 'shop' && !paymentsAvailable()) throw Error(noPayments)
    if ((q.action === 'shop' || q.action === 'removeShop') && profile !== 'default')
      throw Error('Manage Shop Pay on the default Bot.')
    if ('ticket' in q) {
      const f = this.active
      if (!f || q.ticket !== f.login.ticket || f.owner !== identity || f.profile !== profile)
        throw Error(stale)
      if (q.action === 'cancel') {
        await this.end(f, true)
        return { message: 'Sign-in cancelled.' }
      }
      if (f.busy) throw Error('Wait for the current sign-in request.')
      f.busy = true
      const current = () => {
        check()
        if (this.active !== f || Date.now() >= f.expires) throw Error(stale)
      }
      const connector = async () => {
        const server = (await list()).servers.find(s => s.name === f.login.server)
        current()
        if (!server || server.binding !== f.binding) throw Error(stale)
        return server
      }
      try {
        if (q.action === 'open') {
          if (f.callback || f.declined || q.host !== f.page.host) throw Error(stale)
          const server = await connector()
          current()
          if (server.authenticated !== f.wasSignedIn) throw Error(stale)
          // The same page can be opened again until it answers; only one answer is accepted.
          const opened = f.login.opened
          // A fast browser can return before openExternal resolves.
          f.login = { ...f.login, opened: true }
          try {
            await openAuthorizationPage(f.page, q.host, this.open)
          } catch (error) {
            if (!f.callback && !f.declined) f.login = { ...f.login, opened }
            throw error
          }
          current()
          return { login: f.login }
        }
        if (q.action !== 'poll') throw Error(stale)
        if (f.declined) {
          await this.end(f, true)
          return { message: 'Sign-in was not approved.' }
        }
        if (!f.callback) return { login: f.login }
        const accepted = await f.callback
        current()
        if (!accepted) {
          await this.end(f, true)
          return { message: 'The gateway could not accept the callback. Start sign-in again.' }
        }
        if (!f.approved) {
          const result = await call('oauth.poll', { name: f.login.server, session_id: f.id })
          current()
          if (result.session_id != null && result.session_id !== f.id) {
            await this.end(f, true)
            throw Error(stale)
          }
          if (result.status === 'pending' && result.ok !== false) return { login: f.login }
          if (result.status !== 'approved' || result.ok !== true) {
            await this.end(f, true)
            return { message: 'Sign-in was not approved.' }
          }
          f.approved = true
        }
        // Registry updates can trail the OAuth receipt. Keep checking the
        // same account, without starting another flow or replaying the code.
        const server = await connector()
        current()
        if (!server.authenticated || server.unavailable) return { login: f.login }
        await this.end(f, false)
        return { message: 'Signed in to ' + f.login.server + '.' }
      } finally {
        f.busy = false
      }
    }
    if (this.busy || this.active) throw Error('Finish the other connector change or sign-in first.')
    this.busy = true
    try {
      const index = await list()
      if (index.revision !== q.revision) throw Error(stale)
      if (q.action === 'shop') {
        if (index.servers.some((s) => s.shop || ['shop', 'shop_pay'].includes(s.name.toLowerCase())))
          throw Error('Review the existing Shop connector in MCP servers first.')
        const saved = await call('add', { name: 'shop', config: shopConfig })
        if (!saved.ok || saved.name !== 'shop') throw Error(stale)
        const after = await list()
        if (!after.servers.some((s) => s.shop && s.enabled && s.oauth && s.name === 'shop'))
          throw Error('Check the saved Shop Pay connector.')
        return { index: after, message: 'Shop Pay installed. Sign in to connect the wallet.' }
      }
      const server = index.servers.find((s) => s.name === q.name)
      if (!server) throw Error(stale)
      const { name } = server
      if (q.action === 'start' && server.shop && !paymentsAvailable()) throw Error(noPayments)
      if (q.action === 'start' && server.oauth && server.enabled) {
        let active: Flow | undefined
        const listener = await mcpCallback(server.shop ? 12345 : 0, (answer) => {
          const f = active
          if (!f || this.active !== f) return
          if (answer.error) {
            f.declined = true
            return
          }
          f.callback = list().then(async index => {
            if (this.active !== f || Date.now() >= f.expires || !index.servers.some(s => s.name === name && s.binding === f.binding &&
                s.authenticated === f.wasSignedIn)) return false
            const response = await call('oauth.callback', { name, session_id: f.id, ...answer })
            return response.ok === true && (response.session_id == null || response.session_id === f.id)
          }).catch(() => false)
        }, () => !!active?.login.opened && this.active === active && Date.now() < active.expires &&
          this.owner(profile) === identity && this.epoch === epoch)
        let id = ''
        try {
          const started = await call('oauth.start', { name, client_redirect_uri: listener.redirect })
          id = string(started.session_id)
          if (!id || id.length > 300) throw Error('This server could not start browser sign-in.')
          const page = authorizationPage(started.auth_url)
          listener.bind(page.url)
          const login = { server: name, host: page.host, ticket: randomUUID() }
          const timer = setTimeout(() => {
            if (active && this.active === active) void this.end(active, true)
          }, 600000)
          timer.unref()
          this.active = active = { id, profile, owner: identity, login, page, listener, timer, expires: Date.now() + 600000,
            binding: server.binding, wasSignedIn: server.authenticated }
          return { login }
        } catch (e) {
          listener.close()
          if (id) await call('oauth.cancel', { name, session_id: id }).catch(() => {})
          throw e
        }
      }
      if (!server.configurable) throw Error('Manage this connector through its plugin.')
      if (q.action === 'removeShop' && server.shop) {
        const removed = await call('remove', { name })
        if (!removed.removed) throw Error(stale)
        const after = await list()
        if (after.servers.some((s) => s.name === name)) throw Error(stale)
        return {
          index: after,
          message: 'Shop Pay connector removed. Manage the provider grant in your Shop account.',
        }
      }
      if (q.action === 'enable' || q.action === 'disable') {
        const enabled = q.action === 'enable'
        if (server.enabled === enabled) throw Error(stale)
        const result = await this.http({
          profile,
          path: '/api/mcp/servers/' + encodeURIComponent(name) + '/enabled',
          includeDefaultProfile: true,
          method: 'PUT',
          body: { enabled },
        })
        check()
        const after = await list()
        if (result.ok === false || !after.servers.some((s) => s.name === name && s.enabled === enabled &&
            s.host === server.host && s.shop === server.shop && s.configurable))
          throw Error(stale)
        return { index: after, message: enabled ? 'Connector enabled.' : 'Connector disabled.' }
      }
      throw Error('Choose a connector that supports browser sign-in.')
    } finally {
      this.busy = false
    }
  }
}
