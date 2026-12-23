import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
type Result = { state: string; iss?: string; code?: string; error?: string }
export async function mcpCallback(port: number, receive: (value: Result) => void, accepting = () => true) {
  let origin = '',
    expected = '',
    used = false
  const server = createServer({ maxHeaderSize: 16384, headersTimeout: 10000 }, (req, res) => {
    const url = URL.parse(req.url || '', origin)
    const params = url?.searchParams
    const state = params?.get('state') || ''
    const code = params?.get('code') || '',
      error = params?.get('error') || '',
      iss = params?.get('iss') || ''
    const valid =
      !used &&
      !!expected &&
      accepting() &&
      !!params &&
      url?.origin === origin &&
      url.host === req.headers.host &&
      req.method === 'GET' &&
      req.url?.startsWith('/callback?') &&
      url.pathname === '/callback' && !url.hash &&
      ['state', 'iss', 'code', 'error'].every((k) => params.getAll(k).length <= 1) &&
      Buffer.byteLength(state) === Buffer.byteLength(expected) &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(state)) &&
      params.has('code') !== params.has('error') &&
      !!(code || error).trim() &&
      code.length <= 8192 &&
      error.length <= 500 &&
      iss.length <= 2048 &&
      !/[\x00-\x1f\x7f]/.test(code + error + iss)
    res.writeHead(valid ? 200 : 400, {
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'",
      'referrer-policy': 'no-referrer',
      connection: 'close',
    })
    res.end(
      valid
        ? 'Return to HQ Bot to check this sign-in. You can close this tab.'
        : 'This sign-in request does not match. Return to HQ Bot.',
    )
    if (valid) {
      used = true
      server.close()
      receive({ state, ...(code ? { code } : { error }), ...(iss ? { iss } : {}) })
    }
  })
  server.maxConnections = 4
  server.setTimeout(10000)
  await new Promise<void>((resolve, reject) => {
    server.once('error', () =>
      reject(
        Error(
          port
            ? 'Close the app using the Shop Pay sign-in port and try again.'
            : 'Cannot start the sign-in callback on this Mac.',
        ),
      ),
    )
    server.listen({ host: '127.0.0.1', port }, () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw Error('Could not start the local sign-in.')
  }
  origin = 'http://127.0.0.1:' + address.port
  const redirect = origin + '/callback'
  return {
    redirect,
    bind(url: string) {
      const params = new URL(url).searchParams
      const state = params.get('state')
      if (
        used || expected || !state?.trim() || /[\x00-\x1f\x7f]/.test(state) ||
        state.length > 4096 ||
        params.getAll('state').length !== 1 ||
        params.getAll('redirect_uri').length !== 1 ||
        params.get('redirect_uri') !== redirect
      )
        throw Error('This service did not return the agreed Mac callback.')
      expected = state
    },
    close() {
      used = true
      expected = ''
      server.close()
      server.closeAllConnections()
    },
  }
}
