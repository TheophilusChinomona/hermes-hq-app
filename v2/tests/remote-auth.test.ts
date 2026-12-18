import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import {
  createRemoteSession,
  isRemoteCredentials,
  normalizeGateway,
  signInRemote,
  type RemoteCredentials,
} from '../electron/remoteAuth'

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
    await assert.rejects(
      signInRemote(
        base,
        async (url) => {
          const target = callback(url)
          if (bad === 'wrong-state') {
            const state = target.searchParams.get('state')!
            target.searchParams.set('state', (state[0] === 'A' ? 'B' : 'A') + state.slice(1))
          }
          if (bad === 'duplicate') target.searchParams.append('code', 'other')
          if (bad === 'error') target.searchParams.set('error', 'refused')
          await loopback(target)
        },
        AbortSignal.timeout(4000),
      ),
      /confirm the sign-in/,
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
