import { randomBytes } from 'node:crypto'
import { authorizationPage } from './authorizationPage'
import { responseJSON } from './gatewayHttp'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'

const backend = 'https://backend.composio.dev'
const sessions = '/api/v3.1/tool_router/session'
const invalid = 'Composio returned an unexpected response. Check your project and try again.'
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}$/.test(v)
const clean = (s: unknown) => maskSecrets(string(s)).slice(0, 450)
export const plausibleKey = (key: unknown): key is string =>
  typeof key === 'string' && /^[a-zA-Z0-9_.-]{8,256}$/.test(key)
export type Connection = { userId: string; sessionId: string; allBots: boolean }
export type Project = Connection & {
  url: string
  multi: boolean
  key: string
  label: string
  identity: string
}
export type Toolkit = {
  slug: string
  name: string
  description: string
  noAuth: boolean
  status: string
  custom: boolean
}
export type AppAccount = { id: string; status: string; alias: string; created: string }
export function serviceLink(s: unknown) {
  const page = authorizationPage(s)
  if (!/^(?:[a-z0-9-]+\.)*composio\.dev$/.test(page.host))
    throw Error('Composio did not supply a trusted address.')
  return page
}
export function sessionId(s: unknown) {
  try {
    const { url } = serviceLink(s),
      link = new URL(url)
    if (link.search || link.hash) return
    return link.pathname.match(/^\/(?:api\/)?tool_router\/(?:v\d+\/)?([\w.-]+)\/mcp\/?$/)?.[1]
  } catch {
    return
  }
}
export function connection(value: unknown): Connection | undefined {
  if (value == null) return
  const { userId, sessionId, allBots } = record(value)
  if (!id(userId) || !id(sessionId))
    throw Error('The gateway’s Composio record is incomplete. Check the project on the host.')
  return { userId, sessionId, allBots: allBots === true }
}
export function isProject(raw: unknown): raw is Project {
  const p = record(raw)
  return (
    !!connection(p) &&
    plausibleKey(p.key) &&
    sessionId(p.url) === p.sessionId &&
    typeof p.identity === 'string' &&
    typeof p.label === 'string' &&
    typeof p.multi === 'boolean'
  )
}
function identifier(value: unknown) {
  if (!id(value)) throw Error('Choose an available Composio app or account.')
  return value
}
function items(body: Record<string, unknown>) {
  if (!Array.isArray(body.items)) throw Error(invalid)
  return body.items.map(record)
}
export function aliasName(s: string) {
  const alias = string(s).trim().toLowerCase().replace(/\s+/g, '-')
  if (alias && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(alias))
    throw Error('Use up to 32 letters, numbers and dashes.')
  return alias
}
export class ComposioApi {
  constructor(private fetcher: typeof fetch = (...args) => fetch(...args)) {}
  private async send(
    key: string,
    path: string,
    query?: Record<string, string>,
    method = 'GET',
    body?: unknown,
  ) {
    if (!plausibleKey(key)) throw Error('Enter a project API key from Composio.')
    const url = new URL(backend + path)
    if (query) url.search = new URLSearchParams(query).toString()
    const response = await this.fetcher(url, {
      method,
      headers: {
        'x-api-key': key,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(25000),
    }).catch(() => {
      throw Error('Could not reach Composio. Check the connection and try again.')
    })
    if (!response.ok || response.redirected) {
      await response.body?.cancel().catch(() => {})
      throw Error(
        response.status === 401 || response.status === 403
          ? 'Check your Composio project key and permissions.'
          : response.status === 404
            ? 'Composio could not find this project session or account.'
            : response.status === 429
              ? 'Composio is busy. Wait a moment and try again.'
              : 'Composio declined the request. Check project access and the app’s authentication configuration.',
      )
    }
    return responseJSON(response, 4 * 1024 * 1024).catch(() => {
      throw Error(invalid)
    })
  }
  async verify(key: string, known: Connection | undefined, wasMulti = false) {
    const userId = known?.userId ?? 'dispatch-' + randomBytes(6).toString('hex')
    const result = known
      ? await this.send(key, sessions + '/' + identifier(known.sessionId))
      : await this.send(key, sessions, undefined, 'POST', {
          user_id: userId,
          manage_connections: { enable: true },
          multi_account: { enable: true, max_accounts_per_toolkit: 5, require_explicit_selection: false },
        })
    const config = record(result.config)
    const user = string(config.user_id ?? result.user_id)
    const multi = record(config.multi_account ?? result.multi_account).enable
    const session = identifier(result.session_id ?? result.id)
    const url = string(record(result.mcp).url)
    if ((user && user !== userId) || (known && session !== known.sessionId) || sessionId(url) !== session)
      throw Error('The session does not match this Composio project.')
    return {
      userId,
      sessionId: session,
      allBots: known?.allBots ?? false,
      url,
      multi: typeof multi === 'boolean' ? multi : !known || wasMulti,
    }
  }
  async catalog(p: Project, search = '', cursor = '', connected = false, only = '') {
    if (
      typeof search !== 'string' ||
      search.length > 300 ||
      typeof cursor !== 'string' ||
      cursor.length > 1200
    )
      throw Error('Shorten the app search.')
    const response = await this.send(p.key, sessions + '/' + identifier(p.sessionId) + '/toolkits', {
      limit: '50',
      ...(search ? { search } : {}),
      ...(cursor ? { cursor } : {}),
      ...(only ? { toolkits: identifier(only) } : {}),
      ...(connected ? { is_connected: 'true' } : {}),
    })
    const results: Toolkit[] = items(response).map((r) => {
      const meta = record(r.meta),
        status = string(record(r.connected_account).status).toUpperCase()
      const schemes = Array.isArray(r.auth_schemes) ? r.auth_schemes : []
      const noAuth = r.is_no_auth === true || r.no_auth === true || meta.isNoAuth === true
      return {
        slug: identifier(r.slug),
        name: clean(r.name) || identifier(r.slug),
        description: clean(meta.description),
        status,
        noAuth,
        custom:
          !noAuth &&
          !status &&
          schemes.length > 0 &&
          schemes.every((s) => ['OAUTH1', 'OAUTH2'].includes(s)) &&
          Array.isArray(r.composio_managed_auth_schemes) &&
          !r.composio_managed_auth_schemes.length,
      }
    })
    return { results, next: response.next_cursor != null ? String(response.next_cursor) : '' }
  }
  async detail(p: Project, slug: string) {
    const target = identifier(slug)
    const current = await this.catalog(p, '', '', false, slug)
    const app = current.results.find((r) => r.slug === slug)
    if (!app) throw Error('Choose an app from this project.')
    const [accounts, tools] = await Promise.all([
      this.send(p.key, '/api/v3.1/connected_accounts', {
        user_ids: p.userId,
        toolkit_slugs: target,
        order_by: 'created_at',
        order_direction: 'asc',
        limit: '50',
      }),
      this.send(p.key, '/api/v3/tools', { toolkit_slug: target, limit: '50' }).catch(() => undefined),
    ])
    const rows: AppAccount[] = items(accounts)
      .filter(
        (r) =>
          (!r.user_id || r.user_id === p.userId) &&
          (!record(r.toolkit).slug || record(r.toolkit).slug === target) &&
          ['ACTIVE', 'EXPIRED', 'INACTIVE'].includes(string(r.status).toUpperCase()),
      )
      .map((r) => ({
        id: identifier(r.id ?? r.nanoid),
        status: string(r.status).toUpperCase(),
        alias: clean(r.alias),
        created: clean(r.created_at ?? r.createdAt),
      }))
    return {
      app,
      accounts: rows,
      tools: tools
        ? items(tools)
            .slice(0, 50)
            .map((t) => ({ name: clean(t.name ?? t.slug), description: clean(t.description) }))
        : undefined,
    }
  }
  async link(p: Project, slug: string, alias: string) {
    const dir = alias ? sessions : '/api/v3/tool_router/session'
    const data = await this.send(p.key, dir + '/' + identifier(p.sessionId) + '/link', undefined, 'POST', {
      toolkit: identifier(slug),
      ...(alias ? { alias: aliasName(alias) } : {}),
    })
    return { page: serviceLink(data.redirect_url), account: identifier(data.connected_account_id) }
  }
  async rename(p: Project, account: string, alias: string) {
    await this.send(p.key, '/api/v3.1/connected_accounts/' + identifier(account), undefined, 'PATCH', {
      alias: aliasName(alias),
    })
  }
  async disconnect(p: Project, account: string) {
    await this.send(p.key, '/api/v3/connected_accounts/' + identifier(account), undefined, 'DELETE')
  }
}
