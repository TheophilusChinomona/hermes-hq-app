import { connect, type TLSSocket } from 'node:tls'
import { isIP, type Socket } from 'node:net'
import type { ClientOptions } from 'ws'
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
// The inspection handshake transmits no HTTP request or credential. For a
// pinned connection, ws gets no socket at all before the exact certificate
// matches. Unpinned wss connections continue to use normal TLS verification.
function negotiate(address: string, signal: AbortSignal, expected?: string) {
  const target = endpoint(address)
  const pin = expected === undefined ? undefined : certificatePin(expected)
  return new Promise<{ socket: TLSSocket; fingerprint: string; trusted: boolean }>((resolve, reject) => {
    const failed = () =>
      finish(
        new OpenClawError(
          'CERTIFICATE_UNAVAILABLE',
          'Could not verify the OpenClaw certificate. Check the address and port.',
        ),
      )
    let settled = false
    const socket = connect({ ...target, rejectUnauthorized: false })
    const timer = setTimeout(failed, 15000)
    function finish(error?: OpenClawError, fingerprint?: string) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', failed)
      if (error || !fingerprint) {
        socket.destroy()
        reject(error ?? mismatch())
        return
      }
      resolve({ socket, fingerprint, trusted: socket.authorized })
    }
    socket.once('error', failed)
    socket.once('close', failed)
    signal.addEventListener('abort', failed, { once: true })
    if (signal.aborted) return failed()
    socket.once('secureConnect', () => {
      try {
        const fingerprint = certificatePin(socket.getPeerCertificate().fingerprint256)
        if (pin && fingerprint !== pin) return finish(mismatch())
        finish(undefined, fingerprint)
      } catch {
        finish(mismatch())
      }
    })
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
