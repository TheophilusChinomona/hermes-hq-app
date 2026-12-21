import { connect, type ConnectionOptions, type TLSSocket } from 'node:tls'
import { isIP, type Socket } from 'node:net'
import type { ClientOptions } from 'ws'
import { getNetworkProxy, resolveProxyRule } from './networkProxy'
import { certificatePin, openClawAddress, OpenClawError } from '../src/shared/openClaw'

function endpoint(input: string) {
  const url = new URL(openClawAddress(input))
  if (url.protocol !== 'wss:') throw Error('A certificate requires a secure OpenClaw address.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  return {
    host,
    port: Number(url.port || 443),
    servername: isIP(host) ? undefined : host,
    minVersion: 'TLSv1.2' as const,
  }
}
const mismatch = () =>
  new OpenClawError(
    'CERTIFICATE_CHANGED',
    'The OpenClaw certificate does not match the verified fingerprint. Check it with the gateway owner.',
  )
const localNetCodes = new Set(['EHOSTUNREACH', 'EPERM', 'ENETUNREACH', 'EHOSTDOWN'])
const dnsCodes = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME'])

function extractCode(err: unknown, depth = 0): string | undefined {
  if (!err || typeof err !== 'object' || depth > 4) return undefined
  const e = err as { code?: unknown; cause?: unknown; errors?: unknown }
  if (typeof e.code === 'string' && e.code) return e.code
  if (e.cause) {
    const nested = extractCode(e.cause, depth + 1)
    if (nested) return nested
  }
  if (Array.isArray(e.errors)) {
    for (const item of e.errors) {
      const nested = extractCode(item, depth + 1)
      if (nested) return nested
    }
  }
  return undefined
}

function unavailableError(err?: unknown): OpenClawError {
  if (err instanceof OpenClawError) return err
  const code = extractCode(err)
  if (code && localNetCodes.has(code))
    return new OpenClawError(
      'CERTIFICATE_UNAVAILABLE',
      'Could not reach the OpenClaw gateway. On Mac, allow HQ in System Settings → Privacy & Security → Local Network, and check your network or VPN.',
    )
  if (code === 'ECONNREFUSED')
    return new OpenClawError(
      'CERTIFICATE_UNAVAILABLE',
      'OpenClaw refused the connection. Check that the gateway is running and the port is open.',
    )
  if (code && dnsCodes.has(code))
    return new OpenClawError(
      'CERTIFICATE_UNAVAILABLE',
      'Could not find the OpenClaw gateway host. Check the address, DNS, VPN or Tailscale.',
    )
  return new OpenClawError(
    'CERTIFICATE_UNAVAILABLE',
    'Could not verify the OpenClaw certificate. Check the address and port.',
  )
}

// The inspection handshake transmits no HTTP request or credential. For a
// pinned connection, ws gets no socket at all before the exact certificate
// matches. Unpinned wss connections continue to use normal TLS verification.
function negotiate(address: string, signal: AbortSignal, expected?: string) {
  const target = endpoint(address)
  const pin = expected === undefined ? undefined : certificatePin(expected)
  return new Promise<{ socket: TLSSocket; fingerprint: string; trusted: boolean }>((resolve, reject) => {
    let settled = false
    let activeSocket: TLSSocket | undefined
    const abortController = new AbortController()
    const failed = (err?: unknown) => finish(unavailableError(err))
    const timer = setTimeout(() => failed(), 15000)
    function finish(error?: OpenClawError, fingerprint?: string) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      if (error || !fingerprint || !activeSocket) {
        abortController.abort()
        activeSocket?.destroy()
        reject(error ?? mismatch())
        return
      }
      resolve({ socket: activeSocket, fingerprint, trusted: activeSocket.authorized })
    }
    const onAbort = () => failed()
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) return failed()

    const inspectConnected = (socket: TLSSocket) => {
      try {
        const fingerprint = certificatePin(socket.getPeerCertificate().fingerprint256)
        if (pin && fingerprint !== pin) return finish(mismatch())
        finish(undefined, fingerprint)
      } catch {
        finish(mismatch())
      }
    }

    const hooks = getNetworkProxy()
    const tlsOpts: ConnectionOptions = {
      servername: target.servername,
      minVersion: target.minVersion,
      rejectUnauthorized: false,
    }
    const connectDirect = () => {
      if (settled) return
      const socket = connect({ ...target, rejectUnauthorized: false })
      activeSocket = socket
      socket.once('error', (err) => failed(err))
      socket.once('close', () => failed())
      socket.once('secureConnect', () => inspectConnected(socket))
    }

    if (!hooks) {
      connectDirect()
      return
    }
    void (async () => {
      try {
        const proxyRule = await resolveProxyRule(address)
        if (settled) return
        if (!proxyRule) {
          connectDirect()
          return
        }
        const combinedSignal = AbortSignal.any([signal, abortController.signal, AbortSignal.timeout(15000)])
        const socket = await hooks.openTls(proxyRule, target.host, target.port, tlsOpts, combinedSignal)
        if (settled) {
          socket.destroy()
          return
        }
        activeSocket = socket
        socket.once('error', (err) => failed(err))
        socket.once('close', () => failed())
        // `openTls` normally resolves after TLS handshake completes; fall back to `secureConnect` if still handshaking.
        const peer = socket.getPeerCertificate()
        if (peer && peer.fingerprint256) inspectConnected(socket)
        else socket.once('secureConnect', () => inspectConnected(socket))
      } catch (err) {
        failed(err)
      }
    })()
  })
}
export async function inspectOpenClawCertificate(address: string, signal: AbortSignal) {
  const { socket, fingerprint, trusted } = await negotiate(address, signal)
  socket.destroy()
  return { address: openClawAddress(address), fingerprint, trusted }
}

export function pinnedConnection(
  address: string,
  pin: string,
  signal: AbortSignal,
): ClientOptions['createConnection'] {
  endpoint(address)
  const expected = certificatePin(pin)
  // Node's HTTP client allows asynchronous socket assignment. The ws
  // declaration only exposes net.createConnection's synchronous overload.
  return ((_options: unknown, done: (error: Error | null, socket?: Socket) => void) => {
    void negotiate(address, signal, expected).then(
      ({ socket }) => {
        if (signal.aborted) {
          socket.destroy()
          done(mismatch())
          return
        }
        done(null, socket)
      },
      (error) => done(error instanceof Error ? error : mismatch()),
    )
  }) as unknown as ClientOptions['createConnection']
}
