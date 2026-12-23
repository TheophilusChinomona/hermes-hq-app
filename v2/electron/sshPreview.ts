import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { Session } from 'electron'
import type { SSHGateway } from './sshGateway'

const header = 'x-hq-preview'
const unavailable = 'This private preview closed. Open it again from its SSH gateway.'
function sameSecret(actual: string | string[] | undefined, expected: string) {
  if (typeof actual !== 'string') return false
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}
// A development site needs a real origin for relative navigation and sockets.
// Only one isolated tab can add the random header. Never send it to the site.
export class SSHPreview {
  private grant: ReturnType<SSHGateway['preview']>
  private secret = randomBytes(32).toString('hex')
  private connections = new Set<Duplex>()
  private life = new AbortController()
  private server = createServer({ maxHeaderSize: 32768, requestTimeout: 60000, headersTimeout: 8000 })
  private idle?: NodeJS.Timeout
  private local = ''
  private ready: Promise<void>
  constructor(
    connection: SSHGateway,
    url: string,
    private ended: () => void,
  ) {
    this.grant = connection.preview(url, () => this.close(true))
    this.server.maxConnections = 64
    this.server.on('connection', (socket) => {
      this.connections.add(socket)
      socket.on('error', () => socket.destroy())
      socket.once('close', () => this.connections.delete(socket))
    })
    this.server.on('request', (req, res) => void this.send(req, res))
    this.server.on('upgrade', (req, socket, head) => void this.send(req, undefined, socket, head))
    this.server.on('connect', (_req, socket) => socket.destroy())
    this.ready = new Promise<void>((resolve, reject) => {
      this.server.on('error', () => {
        this.close(true)
        reject(Error(unavailable))
      })
      this.server.listen(0, '127.0.0.1', () => {
        const address = this.server.address()
        if (!address || typeof address === 'string' || this.closed) {
          this.server.close()
          reject(Error(unavailable))
          return
        }
        this.local = 'http://127.0.0.1:' + address.port
        this.renew()
        resolve()
      })
    })
    this.ready.catch(() => {})
  }
  get closed() {
    return this.life.signal.aborted
  }
  get origin() {
    return this.grant.target.origin
  }
  private renew() {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.close(true), 15 * 60000)
    this.idle.unref()
  }
  async address(raw: string) {
    await this.ready
    const url = new URL(raw)
    if (this.closed || url.origin !== this.origin || url.username || url.password) throw Error(unavailable)
    return this.local + url.pathname + url.search + url.hash
  }
  original(raw: string) {
    const url = URL.parse(raw)
    if (url && this.local && url.origin === this.local && !url.username && !url.password)
      return this.origin + url.pathname + url.search + url.hash
  }
  bind(session: Session, view: number) {
    const allowed = (id: number | undefined, raw: string) => {
      const url = URL.parse(raw.replace(/^ws:/, 'http:'))
      return (
        !this.closed &&
        id === view &&
        !!this.local &&
        !!url &&
        url.origin === this.local &&
        !url.username &&
        !url.password
      )
    }
    session.webRequest.onBeforeRequest((q, done) => done({ cancel: !allowed(q.webContentsId, q.url) }))
    session.webRequest.onBeforeSendHeaders((q, done) => {
      if (!allowed(q.webContentsId, q.url)) return done({ cancel: true })
      const headers = q.requestHeaders
      for (const name in headers) if (name.toLowerCase() === header) delete headers[name]
      headers[header] = this.secret
      done({ requestHeaders: headers })
    })
  }
  private async send(req: IncomingMessage, res?: ServerResponse, upgrade?: Duplex, head?: Buffer) {
    const deny = () => {
      if (res && !res.headersSent) res.writeHead(403).end()
      else (upgrade ?? res)?.destroy()
    }
    if (
      this.closed ||
      !sameSecret(req.headers[header], this.secret) ||
      'http://' + req.headers.host !== this.local ||
      !req.url?.startsWith('/') ||
      req.url.startsWith('//') ||
      req.url.includes('\\') ||
      (upgrade && req.headers.upgrade?.toLowerCase() !== 'websocket')
    )
      return deny()
    this.renew()
    const headers: import('node:http').IncomingHttpHeaders = {
      ...req.headers,
      host: new URL(this.origin).host,
    }
    delete headers[header]
    delete headers['proxy-authorization']
    delete headers['proxy-connection']
    if (!upgrade) headers.connection = 'close'
    for (const key of ['origin', 'referer'] as const)
      if (headers[key]?.startsWith(this.local)) headers[key] = headers[key]!.replace(this.local, this.origin)
    try {
      const channel = await this.grant.channel(
        AbortSignal.any([this.life.signal, AbortSignal.timeout(15000)]),
      )
      if (this.closed || req.socket.destroyed) {
        channel.destroy()
        return
      }
      this.connections.add(channel)
      channel.once('close', () => this.connections.delete(channel))
      req.socket.once('close', () => channel.destroy())
      const out = request(
        {
          host: 'hq-ssh.invalid',
          method: req.method,
          path: req.url,
          headers,
          createConnection: () => channel as unknown as Socket,
        },
        (response) => {
          if (!res) {
            response.destroy()
            deny()
            return
          }
          const next = { ...response.headers }
          delete next['proxy-authenticate']
          delete next['www-authenticate']
          delete next['clear-site-data']
          if (next.location) {
            const dest = URL.parse(next.location, this.origin + req.url)
            if (!dest || dest.origin !== this.origin) {
              response.destroy()
              deny()
              return
            }
            next.location = this.local + dest.pathname + dest.search + dest.hash
          }
          res.writeHead(response.statusCode || 502, next)
          response.on('error', () => res.destroy()).pipe(res)
        },
      )
      out.on('error', () => {
        channel.destroy()
        deny()
      })
      if (upgrade) {
        out.on('upgrade', (response, stream, data) => {
          if (this.closed || response.statusCode !== 101) {
            stream.destroy()
            deny()
            return
          }
          const lines = ['HTTP/1.1 101 Switching Protocols', 'Connection: Upgrade', 'Upgrade: websocket']
          for (const name of ['sec-websocket-accept', 'sec-websocket-protocol', 'sec-websocket-extensions']) {
            const value = response.headers[name]
            if (value) lines.push(name + ': ' + value)
          }
          upgrade.write(lines.join('\r\n') + '\r\n\r\n')
          if (data.length) upgrade.write(data)
          if (head?.length) stream.write(head)
          stream.on('error', () => upgrade.destroy())
          stream.pipe(upgrade).pipe(stream)
        })
        out.end()
      } else req.on('error', () => out.destroy()).pipe(out)
    } catch {
      deny()
    }
  }
  close(notify = false) {
    if (this.closed) return
    this.life.abort()
    clearTimeout(this.idle)
    this.grant.release()
    this.server.close()
    for (const connection of this.connections) connection.destroy()
    this.connections.clear()
    if (notify) this.ended()
  }
}
