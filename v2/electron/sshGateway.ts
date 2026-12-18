import { request } from 'node:http'
import { Readable } from 'node:stream'
import type { Socket } from 'node:net'
import type { Client, ClientChannel } from 'ssh2'
import WS from 'ws'
import type { GatewayConnection } from '../vendor/hermes/node/gateway-client'
import { openSSH, type SSHLogin } from './sshIdentity'
import { sshPreviewTarget } from '../src/shared/ssh'
import { responseBytes } from './gatewayHttp'
import type { AuthenticatedFetch } from './remoteTransport'

export const offlineSSH = 'Connect to the SSH gateway again.'
const unavailable = 'Hermes did not answer on this SSH host. Check its dashboard port and start Hermes there.'
const invalid = 'Invalid SSH gateway request.'
export function pageToken(text: string) {
  return /__HERMES_SESSION_TOKEN__\s*=\s*"([A-Za-z0-9_\-.~+/=]{8,512})"/.exec(text)?.[1]
}
function route(path: string) {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\#\x00-\x1f\x7f]/.test(path)
  )
    throw Error(invalid)
  const url = new URL(path, 'http://127.0.0.1')
  if (url.origin !== 'http://127.0.0.1' || (path !== '/' && !url.pathname.startsWith('/api/') && !/^\/dashboard-plugins\/(?:@[\w.-]+\/)?[\w.-]+\/[\w./-]+$/.test(url.pathname)))
    throw Error(invalid)
  return url.pathname + url.search
}

export function forwardedChannel(client: Client, host: string, port: number, signal: AbortSignal) {
  return new Promise<ClientChannel>((resolve, reject) => {
    if (signal.aborted) return reject(Error(offlineSSH))
    let settled = false
    const abort = () => {
      if (settled) return
      settled = true
      reject(Error(unavailable))
    }
    signal.addEventListener('abort', abort, { once: true })
    const done = (err: Error | undefined, channel?: ClientChannel) => {
      signal.removeEventListener('abort', abort)
      if (settled) {
        channel?.destroy()
        return
      }
      if (err || !channel) return abort()
      channel.on('error', () => {})
      settled = true
      resolve(channel)
    }
    try {
      client.forwardOut('127.0.0.1', 0, host, port, done)
    } catch {
      done(Error(offlineSSH))
    }
  })
}

// HTTP and WS both use a pre-opened SSH channel. There is no local dashboard
// listener or fallback to an ordinary network connection. Never follow redirects.
async function overChannel(
  channel: ClientChannel,
  port: number,
  path: string,
  init: RequestInit,
  token?: string,
) {
  const origin = 'http://127.0.0.1:' + port
  const data = new Request(origin + route(path), { ...init, redirect: 'error' })
  const headers = new Headers(data.headers)
  for (const key of [
    'cookie',
    'authorization',
    'connection',
    'proxy-authorization',
    'transfer-encoding',
    'content-length',
    'host',
    'origin',
    'upgrade',
  ])
    headers.delete(key)
  if (token) headers.set('authorization', 'Bearer ' + token)
  headers.set('connection', 'close')
  headers.set('host', '127.0.0.1:' + port)
  headers.set('accept-encoding', 'identity')
  return new Promise<Response>((resolve, reject) => {
    const out = request(
      {
        host: 'hq-ssh.invalid',
        port,
        method: data.method,
        path: route(path),
        headers: Object.fromEntries(headers),
        signal: data.signal,
        createConnection: () => channel as unknown as Socket,
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status < 200 || status >= 600 || (status >= 300 && status < 400 && status !== 304)) {
          res.destroy()
          reject(Error('Hermes returned an unexpected redirect.'))
          return
        }
        const result = new Headers()
        for (const [name, value] of Object.entries(res.headers))
          if (value && name !== 'set-cookie') result.set(name, [value].flat().join(', '))
        const empty = [204, 205, 304].includes(status) || data.method === 'HEAD'
        if (empty) res.resume()
        resolve(
          new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
            status,
            headers: result,
          }),
        )
      },
    )
    out.once('error', () => {
      channel.destroy()
      reject(Error(unavailable))
    })
    if (data.body)
      Readable.fromWeb(data.body as import('node:stream/web').ReadableStream)
        .on('error', () => out.destroy())
        .pipe(out)
    else out.end()
  })
}

export type SSHSocket = (path: string, limit: number, display?: boolean) => Promise<WS>
type Link = { client: Client; token: string }
export class SSHGateway {
  private ready?: Link
  private starting?: Promise<Link>
  private life = new AbortController()
  private previews = new Set<() => void>()
  constructor(readonly login: SSHLogin) {}
  private async request(client: Client, path: string, init: RequestInit, token?: string) {
    route(path)
    const signal = AbortSignal.any([this.life.signal, init.signal ?? AbortSignal.timeout(30000)])
    const channel = await forwardedChannel(client, '127.0.0.1', this.login.dashboard, signal)
    try {
      return await overChannel(channel, this.login.dashboard, path, { ...init, signal }, token)
    } catch (e) {
      channel.destroy()
      throw e
    }
  }
  private async readToken(client: Client) {
    const page = await this.request(client, '/', { headers: { accept: 'text/html' } })
    if (!page.ok) {
      await page.body?.cancel()
      throw Error(unavailable)
    }
    const token = pageToken(new TextDecoder().decode(await responseBytes(page, 2 * 1024 * 1024)))
    if (!token) throw Error('This dashboard requires an account. Connect to its HTTPS address and sign in.')
    return token
  }
  private revoke() {
    for (const close of this.previews) close()
    this.previews.clear()
  }
  private async connect(): Promise<Link> {
    const client = await openSSH(this.login, this.life.signal)
    const close = () => {
      if (this.ready?.client === client) {
        this.ready = undefined
        this.revoke()
      }
    }
    client.once('close', close)
    const cancel = () => client.destroy()
    this.life.signal.addEventListener('abort', cancel, { once: true })
    client.once('close', () => this.life.signal.removeEventListener('abort', cancel))
    try {
      const token = await this.readToken(client)
      if (this.life.signal.aborted) throw Error(offlineSSH)
      return (this.ready = { client, token })
    } catch (error) {
      client.destroy()
      throw error
    }
  }
  async start() {
    if (this.ready) return this.ready
    if (this.life.signal.aborted) throw Error(offlineSSH)
    return (this.starting ??= this.connect().finally(() => {
      this.starting = undefined
    }))
  }
  authenticatedFetch: AuthenticatedFetch = async (path, init = {}) => {
    route(path)
    init.signal?.throwIfAborted()
    const link = await this.start()
    const sent = link.token
    const result = await this.request(link.client, path, init, sent)
    if (result.status !== 401 || init.body instanceof ReadableStream) return result
    await result.body?.cancel()
    if (sent === link.token) link.token = await this.readToken(link.client)
    return this.request(link.client, path, init, link.token)
  }
  private async socketFactory(path: string, limit: number, display = false, fresh = false) {
    const target = new URL(route(path), 'ws://127.0.0.1:' + this.login.dashboard)
    const link = await this.start()
    if (fresh) link.token = await this.readToken(link.client)
    if (!display) target.searchParams.set('token', link.token)
    const channel = await forwardedChannel(
      link.client,
      '127.0.0.1',
      this.login.dashboard,
      AbortSignal.any([this.life.signal, AbortSignal.timeout(20000)]),
    )
    const timer = setTimeout(() => channel.destroy(), 20000)
    return () => {
      clearTimeout(timer)
      const socket = new WS(target, {
        createConnection: () => channel as unknown as Socket,
        handshakeTimeout: 20000,
        followRedirects: false,
        maxPayload: limit,
        perMessageDeflate: false,
      })
      socket.on('error', () => {})
      return socket
    }
  }
  socket: SSHSocket = async (path, limit, display) => (await this.socketFactory(path, limit, display))()
  async attach(profile: string, rooms = false): Promise<GatewayConnection> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(profile) || (rooms && profile !== 'default'))
      throw Error(invalid)
    const path = '/api/ws?profile=' + encodeURIComponent(profile)
    const open = await this.socketFactory(path, 100 * 1024 * 1024, false, !!this.ready)
    return {
      url: 'wss://hq-ssh.invalid' + path,
      protocols: [],
      profile_id: profile,
      instance_id: 'dashboard',
      dashboardProfile: profile,
      dashboardSocket: () => open() as unknown as WebSocket,
    }
  }
  preview(raw: string, close: () => void) {
    const target = sshPreviewTarget(raw)
    const link = this.ready
    if (!target || target.port === this.login.dashboard || target.port === this.login.port || !link)
      throw Error('Open a private app on a separate development port after connecting to SSH.')
    this.previews.add(close)
    return {
      target,
      release: () => this.previews.delete(close),
      channel: (signal: AbortSignal) => {
        if (this.ready !== link || !this.previews.has(close)) throw Error(offlineSSH)
        return forwardedChannel(link.client, target.host, target.port, signal)
      },
    }
  }
  close() {
    this.life.abort()
    this.revoke()
    this.ready?.client.destroy()
    this.ready = undefined
  }
}
