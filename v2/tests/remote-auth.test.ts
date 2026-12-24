import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import {
  classifyNetworkError,
  createRemoteSession,
  inspectGateway,
  isPrivateCleartextHost,
  isRemoteCredentials,
  normalizeGateway,
  signInRemote,
  type RemoteCredentials,
} from '../electron/remoteAuth'
import { GatewayConfigurationError } from '../vendor/hermes/node/gateway-client'
import { needsReauth } from '../src/shared/gateways'
import { classifyOpenClawConnectError } from '../electron/openClawTransport'

const base = 'https://studio.example.invalid:10000/hq'
const status = { auth_required: true, auth_providers: ['nous'], auth_flows: ['native_pkce'] }
const pair = {
  user_id: 42,
  provider: 'nous',
  access_token: 'fixture-access',
  refresh_token: 'fixture-refresh',
  expires_at: Date.now() / 1000 + 3600,
}
const saved: RemoteCredentials = {
  base,
  accessToken: pair.access_token,
  refreshToken: pair.refresh_token,
  userId: '42',
  obtainedAt: Date.now() / 1000,
  expiresAt: pair.expires_at,
}
const loopback = globalThis.fetch

function fixture(t: TestContext, server: (path: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.ok(input.startsWith(base + '/'))
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'manual')
    const path = input.slice(base.length)
    calls.push(path)
    if (path === '/api/status') return Response.json(status)
    return server(path, init)
  })
  return calls
}

function callback(raw: string) {
  const url = new URL(raw)
  assert.equal(url.origin + url.pathname, base + '/auth/native/authorize')
  assert.equal(url.searchParams.get('provider'), 'nous')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.match(raw, /redirect_uri=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Fcallback/)
  const redirect = new URL(url.searchParams.get('redirect_uri')!)
  redirect.searchParams.set('state', url.searchParams.get('state')!)
  redirect.searchParams.set('code', 'fixture-code')
  return redirect
}

test('remote gateway input requires HTTPS and never accepts URL credentials, query parameters or fragments', () => {
  assert.equal(normalizeGateway(' STUDIO.example.invalid:10000/hq/ '), base)
  assert.equal(normalizeGateway(base + '/api/status/'), base)
  assert.equal(normalizeGateway('https://EXAMPLE.invalid/'), 'https://example.invalid')
  for (const value of [
    '',
    'http://gateway',
    'https:/gateway',
    'https://gateway:/',
    'file:///tmp/test',
    'wss://host',
    'https://u:p@studio',
    base + '?token=secret',
    base + '#x',
    '/path',
    base + '/..',
    base + '/%2e%2e',
    'https://host\\name',
    'https://host:0',
  ]) {
    assert.throws(() => normalizeGateway(value), /HTTPS address/)
  }
  assert.ok(isRemoteCredentials(saved))
  for (const invalid of [
    { userId: '' },
    { accessToken: 'bad\nheader' },
    { refreshToken: '' },
    { base: 'http://remote' },
    { expiresAt: Infinity },
  ]) {
    assert.equal(isRemoteCredentials({ ...saved, ...invalid }), false)
  }
})

test(
  'Nous sign-in uses a real loopback callback, S256 binding and a verified bearer before returning',
  { timeout: 5000 },
  async (t) => {
    let challenge = ''
    const calls = fixture(t, (path, init) => {
      if (path === '/auth/native/token') {
        assert.equal(init.method, 'POST')
        const input = JSON.parse(String(init.body))
        assert.equal(input.code, 'fixture-code')
        assert.equal(createHash('sha256').update(input.code_verifier).digest('base64url'), challenge)
        return Response.json(pair)
      }
      assert.equal(path, '/api/auth/me')
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + pair.access_token)
      return Response.json({})
    })
    let landing: Promise<Response> | undefined
    const credentials = await signInRemote(
      base,
      async (url) => {
        challenge = new URL(url).searchParams.get('code_challenge')!
        const target = callback(url)
        const probe = await loopback(target.origin + '/favicon.ico')
        assert.equal(probe.status, 404)
        landing = loopback(target)
        await landing
      },
      AbortSignal.timeout(4000),
    )
    const page = await landing!
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('cache-control'), 'no-store')
    assert.doesNotMatch(await page.text(), /fixture-/)
    assert.ok(isRemoteCredentials(credentials))
    assert.deepEqual({ ...credentials, obtainedAt: saved.obtainedAt }, saved)
    assert.deepEqual(calls, ['/api/status', '/auth/native/token', '/api/auth/me'])
  },
)

test('forged, ambiguous and denied callbacks never cause a token exchange', { timeout: 5000 }, async (t) => {
  const calls = fixture(t, () => assert.fail('Unexpected exchange'))
  for (const bad of ['wrong-state', 'duplicate', 'error']) {
    const controller = new AbortController()
    await assert.rejects(
      signInRemote(
        base,
        async (url) => {
          const target = callback(url)
          if (bad === 'wrong-state') {
            const state = target.searchParams.get('state')!
            target.searchParams.set('state', (state[0] === 'A' ? 'B' : 'A') + state.slice(1))
            const res = await loopback(target)
            assert.equal(res.status, 400)
            assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
            // Invalid state must keep the callback listener alive instead of aborting the active sign-in.
            controller.abort()
            return
          }
          if (bad === 'duplicate') target.searchParams.append('code', 'other')
          if (bad === 'error') target.searchParams.set('error', 'refused')
          await loopback(target)
        },
        AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
      ),
      bad === 'wrong-state' ? /cancelled/ : /confirm the sign-in/,
    )
  }
  assert.deepEqual(calls, ['/api/status', '/api/status', '/api/status'])
})

test(
  'cancel and browser launch failure close the ephemeral listener without exposing private information',
  { timeout: 5000 },
  async (t) => {
    const calls = fixture(t, () => assert.fail('Unexpected exchange'))
    for (const cancel of [true, false]) {
      let target: URL | undefined
      const controller = new AbortController()
      await assert.rejects(
        signInRemote(
          base,
          async (url) => {
            target = callback(url)
            if (cancel) controller.abort()
            else throw Error('The browser error contained a private token')
          },
          controller.signal,
        ),
        cancel ? /Sign-in cancelled/ : /default browser/,
      )
      await assert.rejects(loopback(target!))
    }
    assert.deepEqual(calls, ['/api/status', '/api/status'])
  },
)

test(
  'a false gateway, wrong provider and failed verification cannot produce a saved sign-in',
  { timeout: 5000 },
  async (t) => {
    let rejectAt = 'status'
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/api/status')) return Response.json(rejectAt === 'status' ? {} : status)
      if (url.endsWith('/token'))
        return Response.json(rejectAt === 'exchange' ? { ...pair, provider: 'other' } : pair)
      return new Response('private-body', { status: 403 })
    })
    for (rejectAt of ['status', 'exchange', 'verification']) {
      let opened = false
      await assert.rejects(
        signInRemote(
          base,
          async (url) => {
            opened = true
            await loopback(callback(url))
          },
          AbortSignal.timeout(4000),
        ),
        (error: Error) => {
          assert.doesNotMatch(error.message, /private-body|fixture-access|fixture-code/)
          return true
        },
      )
      assert.equal(opened, rejectAt !== 'status')
    }
  },
)

test('concurrent ticket requests share one rotating token, including late 401 responses', async (t) => {
  const persisted: RemoteCredentials[] = []
  const calls = fixture(t, async (path, init) => {
    if (path === '/auth/native/refresh') {
      assert.equal(init.method, 'POST')
      assert.equal(new Headers(init.headers).has('authorization'), false)
      assert.deepEqual(JSON.parse(String(init.body)), { refresh_token: pair.refresh_token, provider: 'nous' })
      await delay(5)
      return Response.json({ ...pair, refresh_token: 'second-refresh', access_token: 'second-access' })
    }
    if (new Headers(init.headers).get('authorization') === 'Bearer ' + pair.access_token) {
      if (path === '/late') await delay(30)
      return new Response(null, { status: 401 })
    }
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer second-access')
    assert.equal(persisted.length, 1)
    return Response.json({})
  })
  const session = createRemoteSession(saved, async (credentials) => {
    await delay(5)
    persisted.push(credentials)
  })
  const responses = await Promise.all(['/a', '/b', '/late'].map((path) => session.authenticatedFetch(path)))
  assert.deepEqual(
    responses.map((r) => r.status),
    [200, 200, 200],
  )
  assert.equal(calls.filter((p) => p === '/auth/native/refresh').length, 1)
  assert.equal(persisted[0].refreshToken, 'second-refresh')
  assert.equal(saved.refreshToken, 'fixture-refresh')
})

test('expired credentials renew before use and reject a pair for another account', async (t) => {
  const calls = fixture(t, () => Response.json({ ...pair, user_id: 'another' }))
  const session = createRemoteSession({ ...saved, expiresAt: Date.now() / 1000 - 1 }, async () =>
    assert.fail('Wrong user'),
  )
  await assert.rejects(session.authenticatedFetch('/ticket'), /did not accept/)
  assert.deepEqual(calls, ['/auth/native/refresh'])
})

test('main-process gateway fetches reject absolute or out-of-prefix URLs and never follow redirects', async (t) => {
  const calls = fixture(t, () => Response.redirect('https://outside.invalid'))
  const { authenticatedFetch } = createRemoteSession(saved, async () => assert.fail('Unexpected renewal'))
  for (const path of [
    'https://outside.invalid',
    '//outside.invalid',
    '/abc\\..',
    '/../other',
    '/%2e%2e/other',
  ]) {
    await assert.rejects(authenticatedFetch(path), /Invalid gateway request/)
  }
  const reply = await authenticatedFetch('/api/ticket', { redirect: 'follow' })
  assert.equal(reply.status, 302)
  assert.deepEqual(calls, ['/api/ticket'])
})

test('a pending rotation is collected once without leaking the old token into the next ticket request', async (t) => {
  let pending = true
  const calls = fixture(t, (path, init) => {
    if (path === '/auth/native/refresh') {
      if (pending) {
        pending = false
        return Response.json({ error: 'refresh_pending' }, { status: 503, headers: { 'retry-after': '0' } })
      }
      return Response.json({ ...pair, access_token: 'updated', refresh_token: 'rotated' })
    }
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer updated')
    return Response.json({})
  })
  const session = createRemoteSession({ ...saved, expiresAt: saved.obtainedAt - 1 }, async (updated) => {
    assert.equal(updated.refreshToken, 'rotated')
  })
  await session.authenticatedFetch('/ticket')
  assert.deepEqual(calls, ['/auth/native/refresh', '/auth/native/refresh', '/ticket'])
})

test('a network error never exposes the URL, token, or gateway response', async (t) => {
  fixture(t, () => {
    throw Error('private URL ' + base + ' ' + pair.access_token)
  })
  const session = createRemoteSession(saved, async () => assert.fail('Unexpected renewal'))
  await assert.rejects(session.authenticatedFetch('/ticket'), (error: Error) => {
    assert.match(error.message, /HTTPS gateway/)
    assert.doesNotMatch(error.message, /example.invalid|private|fixture-access/)
    return true
  })
})

test('private-network http:// is allowed for loopback, LAN, ULA and Tailscale while public and single-label hosts stay HTTPS-only', () => {
  for (const [input, expected] of [
    ['http://127.0.0.1:9119/', 'http://127.0.0.1:9119'],
    ['http://localhost:9119/hq/', 'http://localhost:9119/hq'],
    ['http://[::1]:9119', 'http://[::1]:9119'],
    ['http://10.0.0.5:9119', 'http://10.0.0.5:9119'],
    ['http://172.16.0.1:9119', 'http://172.16.0.1:9119'],
    ['http://172.31.255.4:9119', 'http://172.31.255.4:9119'],
    ['http://192.168.1.42:9119/api/status', 'http://192.168.1.42:9119'],
    ['http://169.254.1.2:9119', 'http://169.254.1.2:9119'],
    ['http://[fe80::1]:9119', 'http://[fe80::1]:9119'],
    ['http://[fd7a:115c:a1e0::1]:9119', 'http://[fd7a:115c:a1e0::1]:9119'],
    ['http://100.64.0.10:9119', 'http://100.64.0.10:9119'],
    ['http://100.127.255.254:9119', 'http://100.127.255.254:9119'],
    ['http://studio.tailnet.ts.net:9119', 'http://studio.tailnet.ts.net:9119'],
    ['http://studio.local:9119', 'http://studio.local:9119'],
    ['http://studio.lan:9119', 'http://studio.lan:9119'],
    ['http://studio.internal:9119', 'http://studio.internal:9119'],
    ['http://studio.home.arpa:9119', 'http://studio.home.arpa:9119'],
  ] as const) {
    assert.equal(normalizeGateway(input), expected)
    assert.equal(isRemoteCredentials({ ...saved, base: expected }), true)
  }
  for (const rejected of [
    'http://gateway',
    'http://remote',
    'http://studio.example',
    'http://studio.example.invalid:9119',
    'http://8.8.8.8:9119',
    'http://172.32.0.1:9119',
    'http://100.63.255.255:9119',
    'http://100.128.0.1:9119',
    'http://.local:9119',
    'http://..ts.net:9119',
    'http://..local:9119',
    'http://a..local:9119',
    'http://studio.local..:9119',
    'http://-bad.local:9119',
  ]) {
    assert.throws(() => normalizeGateway(rejected), /HTTPS address/)
    assert.equal(isRemoteCredentials({ ...saved, base: rejected }), false)
  }
  assert.equal(isPrivateCleartextHost('gateway'), false)
  assert.equal(isPrivateCleartextHost('fc00:evil.com'), false)
  assert.equal(isPrivateCleartextHost('fe80:not-ipv6'), false)
  assert.equal(isPrivateCleartextHost('..ts.net'), false)
  assert.equal(isPrivateCleartextHost('a..local'), false)
  assert.equal(isPrivateCleartextHost('studio.local..'), false)
  assert.equal(isPrivateCleartextHost('studio.local.'), true)
  assert.equal(isPrivateCleartextHost('100.100.100.100'), true)
})

test('network errors classify TLS, HTTP-on-HTTPS, Local Network, refused and DNS causes without leaking details', () => {
  const errWithCode = (code: string, msg = 'secret-host.invalid') =>
    new TypeError('fetch failed', { cause: Object.assign(new Error(msg), { code }) })
  const httpsUrl = 'https://studio.example.invalid:9119/api/status'
  const privateHttps = 'https://192.168.1.5:9119/api/status'

  for (const code of ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY']) {
    const text = classifyNetworkError(errWithCode(code), httpsUrl)
    assert.match(text, /HTTPS gateway/)
    assert.match(text, /Keychain Access/)
    assert.doesNotMatch(text, /secret-host/)
  }
  assert.match(classifyNetworkError(errWithCode('ERR_TLS_CERT_ALTNAME_INVALID'), httpsUrl), /HTTPS gateway.*hostname/i)
  assert.match(classifyNetworkError(errWithCode('CERT_HAS_EXPIRED'), httpsUrl), /HTTPS gateway.*expired/i)
  assert.match(classifyNetworkError(errWithCode('ERR_SSL_WRONG_VERSION_NUMBER'), privateHttps), /HTTPS gateway.*http:\/\//)
  assert.match(
    classifyNetworkError(errWithCode('EPROTO', 'write EPROTO ssl3_get_record:wrong version number'), privateHttps),
    /HTTPS gateway.*http:\/\//,
  )
  assert.match(classifyNetworkError(errWithCode('ERR_SSL_WRONG_VERSION_NUMBER'), httpsUrl), /HTTPS gateway.*does not appear to speak HTTPS/)
  const aggregateUnreach = new TypeError('fetch failed', {
    cause: new AggregateError([Object.assign(new Error('secret'), { code: 'EHOSTUNREACH' })]),
  })
  assert.match(classifyNetworkError(aggregateUnreach, httpsUrl), /HTTPS gateway.*Local Network/)
  assert.match(classifyNetworkError(errWithCode('EPERM'), httpsUrl), /HTTPS gateway.*Local Network/)
  assert.match(classifyNetworkError(errWithCode('ECONNREFUSED'), httpsUrl), /HTTPS gateway.*refused/)
  assert.match(classifyNetworkError(errWithCode('ENOTFOUND'), httpsUrl), /HTTPS gateway.*Tailscale/)
  assert.match(classifyNetworkError(errWithCode('EAI_AGAIN'), 'http://192.168.1.5:9119/api/status'), /gateway.*Tailscale/)
})

test('password cookies accept valid Domain attributes and trailing-slash subpaths while rejecting unrelated domains', async (t) => {
  const subBase = 'https://sub.studio.example.invalid/app'
  let capturedCookie = ''
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = url.slice(subBase.length)
    if (path === '/api/status') return Response.json({ auth_required: true, auth_providers: ['staff'] })
    if (path === '/api/auth/providers') return Response.json({ providers: [{ name: 'staff', supports_password: true }] })
    if (path === '/auth/password-login') {
      const headers = new Headers()
      headers.append('set-cookie', 'hermes_session_at=domain-ok; Domain=.studio.example.invalid; Path=/app/; Secure; HttpOnly')
      headers.append('set-cookie', 'hermes_session_rt=rt-ok; Domain=sub.studio.example.invalid; Path=/app; Secure; HttpOnly')
      headers.append('set-cookie', 'hermes_session_provider=bad-domain; Domain=other.example.invalid; Path=/')
      headers.append('set-cookie', '__Host-hermes_session_provider=bad-host; Domain=sub.studio.example.invalid; Path=/')
      headers.append('set-cookie', 'hermes_session_provider=bad-tld; Domain=invalid; Path=/')
      return Response.json({ ok: true }, { headers })
    }
    assert.equal(path, '/api/auth/me')
    capturedCookie = new Headers(init.headers).get('cookie') ?? ''
    // Also verify /api/auth/me without numeric user_id falls back cleanly to authenticated username.
    return Response.json({ ok: true, provider: 'staff' })
  })
  const creds = await signInRemote(
    subBase,
    async () => assert.fail('unexpected browser'),
    AbortSignal.timeout(4000),
    { method: 'password', username: 'alex', password: 'fixture-password' },
  )
  assert.equal(creds.userId, 'alex')
  assert.equal(creds.cookies?.hermes_session_at, 'domain-ok')
  assert.equal(creds.cookies?.hermes_session_rt, 'rt-ok')
  assert.equal(creds.cookies?.hermes_session_provider, undefined)
  assert.equal(creds.cookies?.['__Host-hermes_session_provider'], undefined)
  assert.match(capturedCookie, /hermes_session_at=domain-ok/)
  assert.match(capturedCookie, /hermes_session_rt=rt-ok/)
})

test('cookie 401 refreshes single-flight via /api/auth/me, avoids ws-ticket starvation, and fails terminally on /api/auth/me 401', async (t) => {
  const cookieCreds: RemoteCredentials = {
    base,
    userId: 'alex',
    provider: 'basic',
    accessToken: '',
    refreshToken: '',
    obtainedAt: Date.now() / 1000,
    expiresAt: 0,
    cookies: { hermes_session_at: 'stale-at', hermes_session_rt: 'valid-rt' },
  }
  let meCalls = 0
  let releaseSlow!: () => void
  const slowStarted = new Promise<void>((resolve) => {
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      const path = url.slice(base.length)
      const cookie = new Headers(init.headers).get('cookie') ?? ''
      if (path === '/api/slow') {
        resolve()
        await new Promise<void>((done) => {
          releaseSlow = done
        })
        return Response.json({ ok: true })
      }
      if (path === '/api/auth/me') {
        meCalls++
        if (cookie.includes('revoked-rt')) return new Response(null, { status: 401 })
        await delay(10)
        return Response.json(
          { ok: true },
          { headers: { 'set-cookie': 'hermes_session_at=fresh-at; Path=/hq/; Secure; HttpOnly' } },
        )
      }
      if (cookie.includes('stale-at')) return new Response(null, { status: 401 })
      assert.match(cookie, /hermes_session_at=fresh-at/)
      return Response.json({ ticket: 'ws-ticket-ok' })
    })
  })
  const savedRotations: string[] = []
  const session = createRemoteSession(cookieCreds, async (next) => {
    savedRotations.push(next.cookies!.hermes_session_at)
  })
  // Start a slow request on cookieFlight, then verify /api/auth/ws-ticket is NOT starved behind it and renews 401!
  const slow = session.authenticatedFetch('/api/slow')
  await slowStarted
  const [ticketA, ticketB] = await Promise.all([
    session.authenticatedFetch('/api/auth/ws-ticket', { method: 'POST', body: '{}' }),
    session.authenticatedFetch('/api/auth/ws-ticket', { method: 'POST', body: '{}' }),
  ])
  assert.equal(ticketA.status, 200)
  assert.equal(ticketB.status, 200)
  assert.equal(meCalls, 1, 'concurrent 401 ticket requests must share one /api/auth/me renewal')
  assert.deepEqual(savedRotations, ['fresh-at'])
  releaseSlow()
  assert.equal((await slow).status, 200)

  // Unrecoverable 401 from /api/auth/me must throw GatewayConfigurationError.
  const revoked = createRemoteSession(
    { ...cookieCreds, cookies: { hermes_session_at: 'stale-at', hermes_session_rt: 'revoked-rt' } },
    async () => {},
  )
  await assert.rejects(
    revoked.authenticatedFetch('/api/auth/ws-ticket', { method: 'POST', body: '{}' }),
    (err: unknown) => err instanceof GatewayConfigurationError,
  )
})

test('Cloudflare Access detects relative /cdn-cgi/access/login, avoids JSON false positives with Access headers, and follows same-origin 308', async (t) => {
  let mode: 'relative' | 'json-with-access' | 'redirect-same' | 'redirect-cross' = 'relative'
  const seen: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    seen.push(url)
    if (mode === 'relative') {
      return new Response(null, { status: 302, headers: { location: '/cdn-cgi/access/login/studio.example.invalid' } })
    }
    if (mode === 'json-with-access') {
      return Response.json({ error: 'forbidden' }, { status: 403, headers: { 'cf-ray': 'abc123' } })
    }
    if (mode === 'redirect-same') {
      if (url === base + '/api/status') return new Response(null, { status: 308, headers: { location: '/hq/api/status/' } })
      return Response.json(status)
    }
    return new Response(null, { status: 308, headers: { location: 'https://outside.invalid/api/status' } })
  })
  const relative = await inspectGateway(base, AbortSignal.timeout(4000))
  assert.equal(relative.protected, true)

  mode = 'json-with-access'
  await assert.rejects(
    inspectGateway(base, AbortSignal.timeout(4000), { client: 'id', secret: 'sec' }),
    /No Hermes gateway found/,
  )

  mode = 'redirect-same'
  const redirected = await inspectGateway(base, AbortSignal.timeout(4000))
  assert.equal(redirected.browser, 'Nous')
  assert.equal(redirected.outdated, false)

  mode = 'redirect-cross'
  seen.length = 0
  await assert.rejects(inspectGateway(base, AbortSignal.timeout(4000)), /No Hermes gateway found/)
  assert.deepEqual(seen, [base + '/api/status'])
})

test('revoked OAuth refresh throws GatewayConfigurationError while transient proactive failure falls back to still-valid access token', async (t) => {
  let mode: 'revoked' | 'transient' = 'revoked'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = url.slice(base.length)
    if (path === '/auth/native/refresh') {
      if (mode === 'revoked') return new Response(null, { status: 401 })
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('net'), { code: 'ECONNRESET' }) })
    }
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + pair.access_token)
    return Response.json({ ok: true })
  })
  const expiredSession = createRemoteSession({ ...saved, expiresAt: Date.now() / 1000 - 10 }, async () => {})
  await assert.rejects(
    expiredSession.authenticatedFetch('/api/ping'),
    (err: unknown) => err instanceof GatewayConfigurationError,
  )

  mode = 'transient'
  const dueSoon = Date.now() / 1000 + 30
  const validSession = createRemoteSession({ ...saved, obtainedAt: dueSoon - 3600, expiresAt: dueSoon }, async () => {})
  const res = await validSession.authenticatedFetch('/api/ping')
  assert.equal(res.status, 200)
})

test('needsReauth matches backend auth refusals and never misfires on TLS, Local Network or transport errors', () => {
  for (const authError of [
    'The gateway did not accept this sign-in. Sign in with the Nous account used to set it up.',
    'The gateway session expired. Sign in again.',
    'Sign in to this gateway again.',
    'Sign in again to refresh your session.',
    'Hermes refused the connection. Sign in again.',
    'Hermes redirected the connection. Sign in again.',
    'Sign in to the gateway again.',
    'OpenClaw refused this sign-in. Check your token, password or paired device.',
    'HQ couldn’t save the new device grant. Sign in again.',
  ]) {
    assert.equal(needsReauth(authError), true, `Expected needsReauth to match: ${authError}`)
  }
  const errWithCode = (code: string) =>
    new TypeError('fetch failed', { cause: Object.assign(new Error('net'), { code }) })
  for (const nonAuthError of [
    classifyNetworkError(errWithCode('CERT_HAS_EXPIRED'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('DEPTH_ZERO_SELF_SIGNED_CERT'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('ERR_TLS_CERT_ALTNAME_INVALID'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('EHOSTUNREACH'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('EPERM'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('ECONNREFUSED'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('ENOTFOUND'), 'https://studio.example.invalid/api/status'),
    classifyNetworkError(errWithCode('ERR_SSL_WRONG_VERSION_NUMBER'), 'https://192.168.1.5:9119/api/status'),
    classifyOpenClawConnectError(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }), 'wss://claw.example.invalid/').message,
    classifyOpenClawConnectError(Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' }), 'wss://claw.example.invalid/').message,
    classifyOpenClawConnectError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), 'wss://claw.example.invalid/').message,
    'Check this device’s chat permissions in OpenClaw.',
    'Connect to the SSH gateway again.',
  ]) {
    assert.equal(needsReauth(nonAuthError), false, `Expected needsReauth NOT to match: ${nonAuthError}`)
  }
})

test('password dashboard writes carry the session cookie and no Origin or fetch metadata', async (t) => {
  // Hermes 1.1 refuses a cookie write from another origin and allows one that names none.
  const sent: [string, Headers][] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    sent.push([init.method ?? 'GET', new Headers(init.headers)])
    return Response.json({ ok: true })
  })
  const session = createRemoteSession({
    base, userId: 'alex', provider: 'basic', accessToken: '', refreshToken: '', obtainedAt: Date.now() / 1000, expiresAt: 0,
    cookies: { hermes_session_at: 'demo-at', hermes_session_rt: 'demo-rt' },
  }, async () => {})
  for (const method of ['POST', 'PUT', 'DELETE'])
    assert.equal((await session.authenticatedFetch('/api/sample', { method, body: '{}' })).status, 200)
  assert.deepEqual(sent.map(([method]) => method), ['POST', 'PUT', 'DELETE'])
  for (const [, headers] of sent) {
    assert.match(headers.get('cookie') ?? '', /hermes_session_at=demo-at/)
    assert.deepEqual([...headers.keys()].filter((name) => /^(origin|referer|sec-fetch)/.test(name)), [])
  }
})
