import { randomBytes, randomUUID } from 'node:crypto'
import { record } from '../src/shared/identity'
import { browserAuthorization } from './remoteAuth'
import { responseBytes } from './gatewayHttp'
import type { PrivateRecord } from './privateRecord'

export const portalOrigin = 'https://portal.nousresearch.com'
const resource = portalOrigin + '/mcp'
const scope = 'mcp:manage_agents'
const protocolVersion = '2025-06-18'
const invalid = 'Nous Portal returned an unexpected response. Refresh and try again.'
const expired = 'Sign in to Hermes Cloud again.'
const validToken = (v: unknown): v is string => typeof v === 'string' && /^[\x21-\x7e]{1,65536}$/.test(v)
export type PortalGrant = { id: string; client: string; access: string; refresh?: string; expires: number }
export function validGrant(data: unknown): data is PortalGrant {
  const v = record(data)
  return (
    validToken(v.id) &&
    validToken(v.client) &&
    validToken(v.access) &&
    (v.refresh === undefined || validToken(v.refresh)) &&
    typeof v.expires === 'number' &&
    Number.isFinite(v.expires)
  )
}
function credentials(client: string, data: unknown, prior?: PortalGrant) {
  const v = record(data)
  const lifetime = Number(v.expires_in)
  const grant = {
    id: prior?.id ?? randomUUID(),
    client,
    access: v.access_token,
    refresh: v.refresh_token ?? prior?.refresh,
    expires: lifetime > 0 && lifetime < 1e10 ? Date.now() + lifetime * 1000 : 0,
  }
  if (!validGrant(grant)) throw Error(invalid)
  return grant
}

export function parsePortalReply(raw: string, stream: boolean, id: number) {
  const replies = stream
    ? raw
        .replaceAll('\r\n', '\n')
        .split('\n\n')
        .map((event) =>
          event
            .split('\n')
            .filter((x) => x.startsWith('data:'))
            .map((x) => x.slice(5).trimStart())
            .join('\n'),
        )
    : [raw]
  for (const item of replies) {
    if (!item.trim()) continue
    let message
    try {
      message = record(JSON.parse(item))
    } catch {
      continue
    }
    if (message.id !== id) continue
    if (message.error) throw Error('Nous Portal declined this request. Refresh and check your access.')
    if ('result' in message) return message.result
  }
  throw Error(invalid)
}

// Keep this app-level management grant separate from every dashboard login.
// An account switch invalidates in-flight reads, reviews and token rotations.
export class CloudPortal {
  private current?: PortalGrant
  private loaded = false
  private rotation?: Promise<PortalGrant>
  private seq = 0
  private session?: string
  private initialized = false
  private generation = 0
  constructor(
    private store: PrivateRecord<PortalGrant>,
    private send: typeof fetch = fetch,
  ) {}
  get account() {
    if (!this.loaded) {
      this.current = this.store.read()
      this.loaded = true
    }
    return this.current?.id
  }
  assert(id: string) {
    if (!id || this.account !== id) throw Error(expired)
  }
  private async auth(path: string, body: string | URLSearchParams, signal: AbortSignal) {
    const response = await this.send(portalOrigin + path, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      headers: {
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/x-www-form-urlencoded',
      },
      body,
    }).catch(() => {
      throw Error('Could not reach Nous Portal. Check your connection.')
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw Error([400, 401].includes(response.status) ? expired : 'Nous Portal could not complete sign-in.')
    }
    try {
      return record(JSON.parse((await responseBytes(response, 256 * 1024)).toString()))
    } catch {
      throw Error(invalid)
    }
  }
  async signIn(open: (url: string) => Promise<void>, signal: AbortSignal) {
    this.store.check()
    const generation = ++this.generation
    const verifier = randomBytes(48).toString('base64url')
    let client = '',
      redirect = ''
    const code = await browserAuthorization(verifier, signal, async (q) => {
      redirect = q.redirect
      const result = await this.auth(
        '/api/oauth/register',
        JSON.stringify({
          client_name: 'HQ Bot',
          redirect_uris: [redirect],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope,
        }),
        signal,
      )
      if (!validToken(result.client_id) || signal.aborted || generation !== this.generation)
        throw Error(invalid)
      client = result.client_id
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: client,
        redirect_uri: redirect,
        code_challenge: q.challenge,
        code_challenge_method: 'S256',
        state: q.state,
        scope,
        resource,
      })
      await open(portalOrigin + '/oauth/authorize?' + params)
    })
    if (!client || !redirect || signal.aborted || generation !== this.generation) throw Error(expired)
    const data = await this.auth(
      '/api/oauth/token',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirect,
        client_id: client,
        code_verifier: verifier,
        resource,
      }),
      signal,
    )
    if (signal.aborted || generation !== this.generation) throw Error(expired)
    const next = credentials(client, data)
    this.store.write(next)
    this.current = next
    this.loaded = true
    this.rotation = undefined
    this.reset()
    return next.id
  }
  signOut(id: string) {
    this.assert(id)
    this.store.clear()
    ++this.generation
    this.current = undefined
    this.rotation = undefined
    this.reset()
  }
  private reset() {
    this.initialized = false
    this.session = undefined
  }
  private async token(id: string, signal: AbortSignal, refused?: string) {
    this.assert(id)
    const prior = this.current!
    if (
      (!refused && (!prior.expires || prior.expires > Date.now() + 60000)) ||
      (refused && refused !== prior.access)
    )
      return prior.access
    if (!prior.refresh) throw Error(expired)
    if (!this.rotation) {
      const flight = this.auth(
        '/api/oauth/token',
        new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: prior.client,
          refresh_token: prior.refresh,
          resource,
        }),
        AbortSignal.timeout(30000),
      )
        .then((data) => {
          if (prior !== this.current) throw Error(expired)
          const next = credentials(prior.client, data, prior)
          this.store.write(next)
          return (this.current = next)
        })
        .finally(() => {
          if (this.rotation === flight) this.rotation = undefined
        })
      this.rotation = flight
    }
    // The shared renewal finishes and is saved even if this caller is cancelled.
    const rotation = this.rotation
    return new Promise<string>((done, fail) => {
      const cancel = () => fail(signal.reason)
      if (signal.aborted) cancel()
      signal.addEventListener('abort', cancel, { once: true })
      rotation
        .then((grant) => done(grant.access), fail)
        .finally(() => signal.removeEventListener('abort', cancel))
    })
  }
  private async post(
    id: string,
    method: string,
    params: unknown,
    signal: AbortSignal,
    refused?: string,
  ): Promise<unknown> {
    const access = await this.token(id, signal, refused)
    this.assert(id)
    signal.throwIfAborted()
    const n = ++this.seq
    const note = method === 'notifications/initialized'
    const res = await this.send(resource, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + access,
        'MCP-Protocol-Version': protocolVersion,
        ...(this.session && method !== 'initialize' ? { 'Mcp-Session-Id': this.session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: note ? undefined : n, method, params }),
    }).catch(() => {
      throw Error('Nous Portal did not confirm this request. Refresh before trying again.')
    })
    // An abandoned read must not install a late session header or reset the
    // session established by its replacement.
    if (signal.aborted) {
      void res.body?.cancel().catch(() => {})
      signal.throwIfAborted()
    }
    this.assert(id)
    if (!res.ok) {
      await res.body?.cancel()
      signal.throwIfAborted()
      if (res.status === 401 && !refused && !res.headers.has('cf-mitigated'))
        return this.post(id, method, params, signal, access)
      if (res.status === 404) this.reset()
      throw Error(
        res.status === 401 ? expired : 'Nous Portal could not complete this request. Refresh and try again.',
      )
    }
    // Headers may arrive long before the body. Keep the previous session
    // until the response has completed and still belongs to this request.
    let bytes: Buffer | undefined
    if (note) await res.body?.cancel()
    else bytes = await responseBytes(res, 4 * 1024 * 1024)
    signal.throwIfAborted()
    this.assert(id)
    const result = bytes && parsePortalReply(
      bytes.toString(),
      res.headers.get('content-type')?.includes('text/event-stream') === true,
      n,
    )
    const session = res.headers.get('mcp-session-id')
    if (session && validToken(session) && session.length <= 1024) this.session = session
    else if (method === 'initialize') this.session = undefined
    return result
  }
  async rpc(id: string, method: 'tools/list' | 'tools/call', params: unknown, signal: AbortSignal) {
    this.assert(id)
    if (!this.initialized) {
      await this.post(
        id,
        'initialize',
        { protocolVersion, capabilities: {}, clientInfo: { name: 'hermes-hq', version: '1' } },
        signal,
      )
      await this.post(id, 'notifications/initialized', undefined, signal)
      signal.throwIfAborted()
      this.assert(id)
      this.initialized = true
    }
    return this.post(id, method, params, signal)
  }
}
