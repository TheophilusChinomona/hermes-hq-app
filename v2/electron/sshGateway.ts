import { checkRequest } from './requestAdmission'
import { Agent as HttpAgent, request, type ClientRequestArgs } from 'node:http'
import { Readable, Transform, type Duplex } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import type { Socket } from 'node:net'
import type { Client, ClientChannel } from 'ssh2'
import type WS from 'ws'
import { MeasuredSocket } from './measuredSocket'
import type { GatewayConnection } from '../vendor/hermes/node/gateway-client'
import { openSSH, type SSHLogin } from './sshIdentity'
import { readHostToken } from './sshHostToken'
import { record } from '../src/shared/identity'
import { sshPreviewTarget } from '../src/shared/ssh'
import { responseBytes } from './gatewayHttp'
import type { AuthenticatedFetch } from './remoteTransport'

export const offlineSSH = 'Connect to the SSH gateway again.'
const unavailable = 'Hermes did not answer on this SSH host. Check its dashboard port and start Hermes there.'
const forwardingDisabled =
  'SSH port forwarding is disabled on this server (AllowTcpForwarding). Enable local TCP forwarding in sshd_config and try again.'
const requiresAccount = 'This dashboard requires an account. Connect to its HTTPS address and sign in.'
const unreadableToken =
  'Hermes is running, but this SSH user cannot read its sign-in file. Use the same user that runs Hermes, or restart it with hermes dashboard --no-open.'
const invalid = 'Invalid SSH gateway request.'
const MAX_HTTP_CHANNELS = 4
const MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024
const TOKEN_MAX_BYTES = 2 * 1024 * 1024
const INLINE_BUFFER_LIMIT = 256 * 1024

class ForwardConnectError extends Error {}
class RedirectError extends Error {}

export function pageToken(text: string) {
  return /__HERMES_SESSION_TOKEN__\s*=\s*(['"])([A-Za-z0-9_\-.~+/=]{8,512})\1/.exec(text)?.[2]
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

export function classifyForwardError(err: unknown): Error {
  const e = (err && typeof err === 'object' ? err : {}) as {
    reason?: unknown
    code?: unknown
    message?: unknown
  }
  const reason = typeof e.reason === 'string' ? e.reason.toUpperCase() : ''
  const msg = typeof e.message === 'string' ? e.message : ''
  if (
    e.reason === 1 ||
    reason === 'ADMINISTRATIVELY_PROHIBITED' ||
    e.code === 1 ||
    /administratively prohibited|forwarding.*disabled|allowtcpforwarding/i.test(msg)
  )
    return new Error(forwardingDisabled)
  if (/not connected|closed|ended|destroyed/i.test(msg)) return new Error(offlineSSH)
  if (
    e.reason === 2 ||
    reason === 'CONNECT_FAILED' ||
    e.code === 2 ||
    e.code === 'ECONNREFUSED' ||
    /connect failed|econnrefused|open failed/i.test(msg)
  )
    return new ForwardConnectError(unavailable)
  return new ForwardConnectError(unavailable)
}

export function forwardedChannel(client: Client, host: string, port: number, signal: AbortSignal) {
  return new Promise<ClientChannel>((resolve, reject) => {
    if (signal.aborted) return reject(Error(offlineSSH))
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      reject(error)
    }
    const abort = () => fail(Error(unavailable))
    signal.addEventListener('abort', abort, { once: true })
    const done = (err: Error | undefined, channel?: ClientChannel) => {
      signal.removeEventListener('abort', abort)
      if (settled) {
        channel?.destroy()
        return
      }
      if (err || !channel) return fail(err ? classifyForwardError(err) : new ForwardConnectError(unavailable))
      channel.on('error', () => {})
      settled = true
      resolve(channel)
    }
    try {
      client.forwardOut('127.0.0.1', 0, host, port, done)
    } catch {
      fail(Error(offlineSSH))
    }
  })
}

async function forwardedDashboardChannel(
  client: Client,
  preferredHost: () => '127.0.0.1' | '::1',
  port: number,
  signal: AbortSignal,
  onFallback?: (host: '::1') => void,
): Promise<ClientChannel> {
  const host = preferredHost()
  try {
    return await forwardedChannel(client, host, port, signal)
  } catch (err) {
    if (host === '127.0.0.1' && err instanceof ForwardConnectError && !signal.aborted) {
      try {
        const channel = await forwardedChannel(client, '::1', port, signal)
        onFallback?.('::1')
        return channel
      } catch {
        throw err
      }
    }
    throw err
  }
}

function compatSocket(channel: ClientChannel) {
  const sock = channel as ClientChannel & Partial<Socket>
  if (typeof sock.setNoDelay !== 'function') sock.setNoDelay = () => sock as Socket
  if (typeof sock.setKeepAlive !== 'function') sock.setKeepAlive = () => sock as Socket
  if (typeof sock.setTimeout !== 'function') sock.setTimeout = () => sock as Socket
  if (typeof sock.ref !== 'function') sock.ref = () => sock as Socket
  if (typeof sock.unref !== 'function') sock.unref = () => sock as Socket
  return sock as unknown as Socket
}

function createChannelAgent(
  client: Client,
  dashboard: number,
  life: AbortSignal,
  getHost: () => '127.0.0.1' | '::1',
  onFallback?: (host: '::1') => void,
  keepAlive = true,
) {
  class SSHAgent extends HttpAgent {
    override createConnection(
      _options: ClientRequestArgs,
      cb?: (err: Error | null, stream: Duplex) => void,
    ) {
      const signal = AbortSignal.any([life, AbortSignal.timeout(20000)])
      forwardedDashboardChannel(client, getHost, dashboard, signal, onFallback).then(
        (channel) => cb?.(null, compatSocket(channel)),
        (error) => cb?.(error instanceof Error ? error : Error(unavailable), undefined as unknown as Duplex),
      )
      return undefined as unknown as Duplex
    }
  }
  return new SSHAgent(
    keepAlive
      ? {
          keepAlive: true,
          keepAliveMsecs: 15000,
          maxSockets: MAX_HTTP_CHANNELS,
          maxFreeSockets: MAX_HTTP_CHANNELS,
          scheduling: 'lifo',
        }
      : { keepAlive: false, maxSockets: 1 },
  )
}

function decodedBody(res: Readable, encoding: string) {
  const normalized = encoding.trim().toLowerCase()
  if (!normalized || normalized === 'identity') return { stream: res, decoded: false }
  const decoder =
    normalized === 'gzip' || normalized === 'x-gzip'
      ? createGunzip()
      : normalized === 'deflate'
        ? createInflate()
        : normalized === 'br'
          ? createBrotliDecompress()
          : undefined
  if (!decoder) {
    res.destroy()
    throw Error('The gateway returned an unsupported response encoding.')
  }
  let total = 0
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      total += chunk.byteLength
      if (total > MAX_DECOMPRESSED_BYTES) {
        done(Error('The service returned too much data.'))
        return
      }
      done(null, chunk)
    },
  })
  const cleanup = () => {
    decoder.destroy()
    res.destroy()
  }
  res.once('error', (err) => decoder.destroy(err))
  decoder.once('error', (err) => limiter.destroy(err))
  limiter.once('close', cleanup)
  res.pipe(decoder).pipe(limiter)
  return { stream: limiter as Readable, decoded: true }
}

// HTTP and WS use SSH forwarded channels only. HTTP shares a bounded keep-alive
// pool per SSH connection. There is no local dashboard listener or fallback to
// an ordinary network connection. Never follow redirects.
class StaleSocketError extends Error {}

type HttpSlot = { release: () => void }
type Link = {
  client: Client
  agent: HttpAgent
  dashboardHost: '127.0.0.1' | '::1'
  token: string
  staleToken?: string
  refreshing?: Promise<string>
  activeHttp: number
  httpWaiters: (() => void)[]
}

function acquireHttpSlot(link: Link, signal: AbortSignal): Promise<HttpSlot> {
  if (signal.aborted) return Promise.reject(Error(unavailable))
  const makeSlot = (): HttpSlot => {
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        const next = link.httpWaiters.shift()
        if (next) next()
        else link.activeHttp = Math.max(0, link.activeHttp - 1)
      },
    }
  }
  if (link.activeHttp < MAX_HTTP_CHANNELS) {
    link.activeHttp++
    return Promise.resolve(makeSlot())
  }
  return new Promise<HttpSlot>((resolve, reject) => {
    const wake = () => {
      signal.removeEventListener('abort', onAbort)
      resolve(makeSlot())
    }
    const onAbort = () => {
      const idx = link.httpWaiters.indexOf(wake)
      if (idx >= 0) link.httpWaiters.splice(idx, 1)
      reject(Error(unavailable))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    link.httpWaiters.push(wake)
  })
}

function bodyFromStream(
  stream: Readable,
  status: number,
  headers: Headers,
  finish: () => void,
): Promise<Response> {
  const contentType = headers.get('content-type') ?? ''
  const lengthHeader = headers.get('content-length')
  const knownLength = lengthHeader === null ? NaN : Number(lengthHeader)
  const streamingOnly =
    status === 206 ||
    /^(?:video|audio|image)\/|application\/octet-stream/i.test(contentType) ||
    (Number.isFinite(knownLength) && knownLength > INLINE_BUFFER_LIMIT)
  if (streamingOnly) {
    stream.once('end', finish)
    stream.once('close', finish)
    stream.once('error', finish)
    return Promise.resolve(
      new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers }),
    )
  }
  // Buffer small JSON/text responses so callers doing Promise.all(requests) before reading
  // bodies never deadlock the bounded keep-alive SSH channel pool.
  return new Promise<Response>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let switched = false
    const onData = (chunk: Buffer) => {
      chunks.push(chunk)
      size += chunk.byteLength
      if (size > INLINE_BUFFER_LIMIT) {
        switched = true
        stream.off('data', onData)
        stream.off('end', onEnd)
        stream.off('error', onError)
        stream.off('close', onClose)
        stream.pause()
        const prefix = chunks.splice(0)
        const web = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const part of prefix) {
              try {
                controller.enqueue(part)
              } catch {
                stream.destroy()
                finish()
                return
              }
            }
            stream.on('data', (next: Buffer) => {
              if (stream.destroyed) return
              try {
                controller.enqueue(next)
                if (controller.desiredSize !== null && controller.desiredSize <= 0) stream.pause()
              } catch {
                stream.destroy()
                finish()
              }
            })
            stream.once('end', () => {
              finish()
              try { controller.close() } catch {}
            })
            stream.once('error', (err) => {
              finish()
              try { controller.error(err) } catch {}
            })
            stream.once('close', () => {
              finish()
              try { controller.error(Error(unavailable)) } catch {}
            })
            if (controller.desiredSize === null || controller.desiredSize > 0) stream.resume()
          },
          pull() {
            if (!stream.destroyed) stream.resume()
          },
          cancel() {
            stream.destroy()
            finish()
          },
        })
        resolve(new Response(web, { status, headers }))
      }
    }
    const onEnd = () => {
      if (switched) return
      switched = true
      stream.off('data', onData)
      stream.off('error', onError)
      stream.off('close', onClose)
      finish()
      resolve(new Response(Buffer.concat(chunks), { status, headers }))
    }
    const onError = (err: Error) => {
      if (switched) return
      switched = true
      stream.off('data', onData)
      stream.off('end', onEnd)
      stream.off('close', onClose)
      finish()
      reject(err)
    }
    const onClose = () => {
      if (switched) return
      switched = true
      stream.off('data', onData)
      stream.off('end', onEnd)
      stream.off('error', onError)
      finish()
      reject(Error(unavailable))
    }
    stream.on('data', onData)
    stream.once('end', onEnd)
    stream.once('error', onError)
    stream.once('close', onClose)
  })
}

async function overChannel(
  agent: HttpAgent,
  port: number,
  path: string,
  init: RequestInit,
  token?: string,
  onDone?: () => void,
) {
  const finish = (() => {
    let done = false
    return () => {
      if (done) return
      done = true
      onDone?.()
    }
  })()
  const origin = 'http://127.0.0.1:' + port
  let data: Request
  try {
    data = new Request(origin + route(path), { ...init, redirect: 'error' })
  } catch (err) {
    finish()
    throw err
  }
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
  headers.set('host', '127.0.0.1:' + port)
  headers.set('accept-encoding', 'gzip, deflate, br')
  return new Promise<Response>((resolve, reject) => {
    let responded = false
    const out = request(
      {
        agent,
        host: 'hq-ssh.invalid',
        port,
        method: data.method,
        path: route(path),
        headers: Object.fromEntries(headers),
        signal: data.signal,
      },
      (res) => {
        responded = true
        const status = res.statusCode ?? 0
        if (status < 200 || status >= 600 || (status >= 300 && status < 400 && status !== 304)) {
          res.destroy()
          finish()
          reject(
            status >= 300 && status < 400
              ? new RedirectError('Hermes returned an unexpected redirect.')
              : Error('Hermes returned an unexpected redirect.'),
          )
          return
        }
        const result = new Headers()
        for (const [name, value] of Object.entries(res.headers))
          if (value && name !== 'set-cookie') result.set(name, [value].flat().join(', '))
        const empty = [204, 205, 304].includes(status) || data.method === 'HEAD'
        if (empty) {
          res.once('end', finish)
          res.once('close', finish)
          res.once('error', finish)
          res.resume()
          resolve(new Response(null, { status, headers: result }))
          return
        }
        try {
          const { stream, decoded } = decodedBody(res, result.get('content-encoding') ?? '')
          if (decoded) {
            result.delete('content-encoding')
            result.delete('content-length')
          }
          bodyFromStream(stream, status, result, finish).then(resolve, reject)
        } catch (err) {
          finish()
          reject(err)
        }
      },
    )
    out.once('error', (err: Error) => {
      finish()
      if (!responded && out.reusedSocket && (data.method === 'GET' || data.method === 'HEAD')) {
        reject(new StaleSocketError(unavailable))
        return
      }
      if (err.message === forwardingDisabled || err.message === offlineSSH) {
        reject(err)
        return
      }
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
export class SSHGateway {
  private ready?: Link
  private starting?: Promise<Link>
  private life = new AbortController()
  private previews = new Set<() => void>()
  constructor(readonly login: SSHLogin) {}
  private async request(link: Link, path: string, init: RequestInit, token?: string) {
    route(path)
    const signal = AbortSignal.any([this.life.signal, init.signal ?? AbortSignal.timeout(30000)])
    for (let attempt = 0; attempt < 2; attempt++) {
      const slot = await acquireHttpSlot(link, signal)
      let handedOff = false
      try {
        checkRequest(init)
        const response = await overChannel(link.agent, this.login.dashboard, path, { ...init, signal }, token, slot.release)
        handedOff = true
        return response
      } catch (e) {
        if (attempt === 0 && e instanceof StaleSocketError && !signal.aborted && !(init.body instanceof ReadableStream)) {
          continue
        }
        throw e instanceof StaleSocketError ? Error(unavailable) : e
      } finally {
        if (!handedOff) slot.release()
      }
    }
    throw Error(unavailable)
  }
  private async readToken(link: Link, refused?: string) {
    // Use a dedicated one-shot channel so stalled pooled HTTP requests cannot block token refresh.
    const controlAgent = createChannelAgent(
      link.client,
      this.login.dashboard,
      this.life.signal,
      () => link.dashboardHost,
      (host) => {
        link.dashboardHost = host
      },
      false,
    )
    const signal = AbortSignal.any([this.life.signal, AbortSignal.timeout(20000)])
    try {
      let page: Response
      try {
        page = await overChannel(controlAgent, this.login.dashboard, '/', { headers: { accept: 'text/html' }, signal })
      } catch (err) {
        if (err instanceof RedirectError) throw Error(requiresAccount)
        throw err
      }
      if (page.status === 401 || page.status === 403) {
        await page.body?.cancel()
        throw Error(requiresAccount)
      }
      if (!page.ok && page.status !== 404) {
        await page.body?.cancel()
        throw Error(unavailable)
      }
      const served = page.ok
      if (served) {
        const token = pageToken(new TextDecoder().decode(await responseBytes(page, TOKEN_MAX_BYTES)))
        if (token) return token
      } else await page.body?.cancel()
      // Newer Hermes puts no token in the page, and hermes serve has no page at
      // all. Its public status says whether an account is needed instead.
      const gated = await overChannel(controlAgent, this.login.dashboard, '/api/status', { signal })
        .then(async (status) => {
          if (!status.ok) return void (await status.body?.cancel())
          return record(JSON.parse((await responseBytes(status, TOKEN_MAX_BYTES)).toString('utf8'))).auth_required
        })
        .catch(() => undefined)
      if (gated !== false) throw Error(served || gated === true ? requiresAccount : unavailable)
      const token = await readHostToken(
        link.client,
        this.login.dashboard,
        AbortSignal.any([this.life.signal, AbortSignal.timeout(20000)]),
        refused,
      )
      if (!token) throw Error(this.life.signal.aborted ? offlineSSH : unreadableToken)
      return token
    } finally {
      controlAgent.destroy()
    }
  }
  private refreshToken(link: Link, sent: string): Promise<string> {
    if (link.token !== sent && link.staleToken !== link.token) return Promise.resolve(link.token)
    return (link.refreshing ??= this.readToken(link, sent)
      .then((token) => {
        if (this.ready === link) {
          link.token = token
          link.staleToken = undefined
        }
        return token
      })
      .finally(() => {
        link.refreshing = undefined
      }))
  }
  private revoke() {
    for (const close of this.previews) close()
    this.previews.clear()
  }
  private async connect(): Promise<Link> {
    const client = await openSSH(this.login, this.life.signal)
    const agent = createChannelAgent(
      client,
      this.login.dashboard,
      this.life.signal,
      () => link.dashboardHost,
      (host) => {
        link.dashboardHost = host
      },
    )
    const link: Link = { client, agent, dashboardHost: '127.0.0.1', token: '', activeHttp: 0, httpWaiters: [] }
    const close = () => {
      agent.destroy()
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
      link.token = await this.readToken(link)
      if (this.life.signal.aborted) throw Error(offlineSSH)
      return (this.ready = link)
    } catch (error) {
      agent.destroy()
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
    const result = await this.request(link, path, init, sent)
    if (result.status !== 401 || init.body instanceof ReadableStream) return result
    await result.body?.cancel()
    const nextToken = await this.refreshToken(link, sent)
    return this.request(link, path, init, nextToken)
  }
  private async socketFactory(path: string, limit: number, display = false) {
    const target = new URL(route(path), 'ws://127.0.0.1:' + this.login.dashboard)
    const link = await this.start()
    const sentToken =
      !display && link.staleToken === link.token
        ? await this.refreshToken(link, link.token)
        : link.token
    if (!display) target.searchParams.set('token', sentToken)
    const channel = await forwardedDashboardChannel(
      link.client,
      () => link.dashboardHost,
      this.login.dashboard,
      AbortSignal.any([this.life.signal, AbortSignal.timeout(20000)]),
      (host) => {
        link.dashboardHost = host
      },
    )
    const timer = setTimeout(() => channel.destroy(), 20000)
    channel.once('close', () => clearTimeout(timer))
    return () => {
      clearTimeout(timer)
      if (this.life.signal.aborted || this.ready !== link) {
        channel.destroy()
        throw Error(offlineSSH)
      }
      const socket = new MeasuredSocket(target, {
        createConnection: () => channel as unknown as Socket,
        handshakeTimeout: 20000,
        followRedirects: false,
        maxPayload: limit,
        perMessageDeflate: false,
      })
      if (!display) {
        socket.once('unexpected-response', (_req, res) => {
          res.destroy()
          if ((res.statusCode === 401 || res.statusCode === 403) && link.token === sentToken)
            link.staleToken = sentToken
          socket.terminate()
        })
      }
      socket.on('error', () => {})
      return socket
    }
  }
  socket: SSHSocket = async (path, limit, display) => (await this.socketFactory(path, limit, display))()
  async attach(profile: string, rooms = false): Promise<GatewayConnection> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(profile) || (rooms && profile !== 'default'))
      throw Error(invalid)
    const path = '/api/ws?profile=' + encodeURIComponent(profile)
    const open = await this.socketFactory(path, 100 * 1024 * 1024, false)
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
    this.ready?.agent.destroy()
    this.ready?.client.destroy()
    this.ready = undefined
  }
}
