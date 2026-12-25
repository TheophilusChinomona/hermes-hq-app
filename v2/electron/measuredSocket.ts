import WS from 'ws'
import type { GatewayConnection } from '../vendor/hermes/node/gateway-client'
import type { SentBytes } from './stagedUpload'

// A photo is part of a gateway request, so it can only travel over the socket. One that is worth a count goes in
// pieces, each sent when the connection has taken the one before. The gateway receives the same single message.
const piece = 64 * 1024
export const measuredFrom = 256 * 1024
const tail = 64
const watched = new Set<{ end: string; progress: SentBytes }>()

/** Counts the next request that ends with this payload. Call the result when the request is over. */
export function countSend(payload: string, progress: SentBytes) {
  if (payload.length < measuredFrom) return () => {}
  const row = { end: payload.slice(-tail), progress }
  watched.add(row)
  return () => {
    watched.delete(row)
  }
}
const watcher = (data: unknown) => {
  if (!watched.size || typeof data !== 'string' || data.length < measuredFrom) return
  const end = data.slice(-4096)
  return [...watched].find((row) => end.includes(row.end))
}

type Send = Parameters<WS['send']>
export class MeasuredSocket extends WS {
  private pieces?: Send[]
  override send(...args: unknown[]) {
    const [data] = args
    // No other message may come between the pieces of one.
    if (this.pieces) return void this.pieces.push(args as Send)
    const row = this.readyState === WS.OPEN ? watcher(data) : undefined
    if (!row) return super.send(...(args as Send))
    const body = Buffer.from(data as string)
    const waiting: Send[] = (this.pieces = [])
    let at = 0
    const next = (error?: Error | null) => {
      if (at && !error) row.progress(at, body.length)
      if (error || at >= body.length || this.readyState !== WS.OPEN) {
        this.pieces = undefined
        const done = args.findLast((arg) => typeof arg === 'function') as
          ((error?: Error) => void) | undefined
        done?.(error ?? (at < body.length ? Error('The connection closed.') : undefined))
        for (const message of waiting) this.send(...message)
        return
      }
      const part = body.subarray(at, at + piece)
      at += part.length
      super.send(part, { binary: false, compress: false, fin: at >= body.length }, next)
    }
    next()
  }
}

const builtIn = globalThis.WebSocket
/** A gateway on another computer gets a socket that can count. One with a socket of its own keeps it, and so does a
 * process whose WebSocket was replaced. */
export function countedConnection(grant: GatewayConnection): GatewayConnection {
  return grant.dashboardSocket || globalThis.WebSocket !== builtIn
    ? grant
    : {
        ...grant,
        dashboardSocket: () => {
          const socket = new MeasuredSocket(grant.url, grant.protocols, {
            followRedirects: false,
            handshakeTimeout: 20_000,
          })
          // The client listens for the first error only. A later one must not end the app.
          socket.on('error', () => {})
          return socket as unknown as WebSocket
        },
      }
}
