import test from 'node:test'
import assert from 'node:assert/strict'
import { ProviderSignIns } from '../electron/providerSignIn'
import { providerRotation } from '../electron/providerPool'
import { authorizationPage } from '../electron/authorizationPage'
import { allowsRead } from '../src/shared/readOnly'
import type { HttpRequest } from '../electron/gatewayHttp'
const profile = 'jasper',
  provider = 'demo',
  root = '/api/providers/oauth'
const make = () => {
  const calls: HttpRequest[] = []
  const opened: string[] = []
  const settings = {
    account: 'Orchard',
    inherited: false,
    logged_in: true,
    sub: 'account2',
    token_preview: 'private-tail',
  }
  const state = {
    identity: 'bot',
    flow: 'pkce',
    url: 'https://login.example.test/authorize?state=private-state',
    revoked: true,
  }
  const auth = new ProviderSignIns(
    async (req) => {
      calls.push(req)
      assert.equal(req.profile, profile)
      assert.equal(req.includeDefaultProfile, true)
      if (req.path === root)
        return {
          providers: [
            { id: provider, flow: state.flow, status: settings, disconnectable: true, split_sign_out: true },
            { id: '../bad' },
          ],
        }
      if (req.path.endsWith('/start'))
        return { session_id: 'private-session', auth_url: state.url, user_code: 'ABC-1234' }
      if (req.path.endsWith('/poll/private-session')) return { status: 'pending', token: 'private-token' }
      if (req.path.endsWith('/submit')) return { ok: true, status: 'approved' }
      if (req.method === 'DELETE') return { ok: true, provider, revoked: state.revoked }
      throw Error('Unexpected request')
    },
    () => state.identity,
    async (url) => {
      opened.push(url)
    },
  )
  const list = async () => (await auth.run({ profile, action: 'list' })).cards!
  const start = async () =>
    (await auth.run({ profile, provider, version: (await list())[0].version, action: 'start' })).login!
  return { auth, list, start, settings, calls, opened, state }
}
test('authorization handoffs show only a reviewed destination and keep sessions, secrets and callbacks private', async () => {
  const { list, start, auth, opened, calls, state } = make()
  const rows = await list()
  assert.equal(rows.length, 1)
  const login = await start()
  const { ticket } = login
  assert.equal(login.host, 'login.example.test')
  assert.equal(login.code, 'ABC-1234')
  assert.doesNotMatch(
    JSON.stringify([rows, login, await auth.run({ profile, action: 'poll', ticket })]),
    /private-|account2/,
  )
  await assert.rejects(auth.run({ profile: 'other', action: 'open', ticket, host: login.host! }))
  await assert.rejects(auth.run({ profile, action: 'open', ticket, host: 'not-reviewed.test' }))
  assert.equal(opened.length, 0)
  await auth.run({ profile, action: 'open', ticket, host: login.host! })
  assert.deepEqual(opened, [state.url])
  assert.match((await auth.run({ profile, action: 'submit', code: 'demo', ticket })).message!, /Signed in/)
  assert.deepEqual(calls.at(-1)?.body, { code: 'demo', session_id: 'private-session' })
  await assert.rejects(auth.run({ profile, action: 'poll', ticket }))
  for (const url of [
    'https://name:password@host.test',
    'https://127.1/',
    'https://[::1]',
    'https://office.local',
    'https://voice-events.invalid/hermes-hq',
    'file:///etc',
    'http://x.test',
    'https://untrusted.test:8888',
    'data:text/html,123',
  ])
    assert.throws(() => authorizationPage(url))
})
test('device code flows cannot accept pasted callbacks or be reused after cancellation, identity change or lock', async () => {
  const { start, state, auth, calls } = make()
  state.flow = 'device_code'
  const { ticket } = await start()
  await assert.rejects(auth.run({ profile, action: 'submit', ticket, code: 'paste' }))
  await assert.rejects(start(), /already open/)
  await auth.run({ profile, action: 'cancel', ticket })
  assert.equal(calls.at(-1)?.path, root + '/sessions/private-session')
  await assert.rejects(auth.run({ profile, action: 'poll', ticket }))
  const next = await start()
  state.identity = 'different'
  await assert.rejects(auth.run({ profile, action: 'poll', ticket: next.ticket }))
  state.identity = 'bot'
  auth.clear()
  await assert.rejects(auth.run({ profile, action: 'poll', ticket: next.ticket }))
  state.url = 'javascript:void(0)'
  await assert.rejects(start())
  assert.equal(calls.at(-1)?.path, root + '/sessions/private-session')
})
test('inheritance and stale account reviews are enforced again before revocation', async () => {
  const { state, auth, list, calls, settings } = make()
  const q = { action: 'disconnect', profile, provider, version: (await list())[0].version } as const
  settings.sub = 'replacement'
  await assert.rejects(auth.run(q), /changed/)
  settings.inherited = true
  await assert.rejects(auth.run({ ...q, version: (await list())[0].version }))
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 0)
  settings.inherited = false
  state.revoked = false
  const current = { ...q, version: (await list())[0].version }
  assert.match((await auth.run(current)).message!, /not confirmed/)
  assert.deepEqual(calls.at(-1)?.query, { mode: 'disconnect', sub: 'replacement' })
  await auth.run({ ...current, action: 'sign_out' })
  assert.equal(calls.at(-1)?.query?.mode, 'sign_out')
  for (const action of ['disconnect', 'sign_out', 'submit', 'open', 'poll', 'start', 'manage'])
    assert.equal(allowsRead('providerSignIn', { profile, action }), false)
  assert.equal(allowsRead('providerSignIn', { profile, action: 'list' }), true)
})
test('rotation writes just the reviewed provider and checks for stale strategies', async () => {
  let strategy = 'fill_first'
  const http = async (r: HttpRequest) => {
    if (r.path === '/api/credentials/pool')
      return { providers: [{ provider, entries: [{ id: '1' }, { id: '2' }] }] }
    if (r.method === 'PUT') {
      assert.deepEqual(r.body, { config: { credential_pool_strategies: { demo: 'round_robin' } } })
      strategy = 'round_robin'
      return { ok: true }
    }
    return { credential_pool_strategies: { demo: strategy, other: 'random' } }
  }
  const q = { profile, provider, edit: { before: strategy, strategy: 'round_robin' } }
  assert.equal(await providerRotation(http, q), 'round_robin')
  await assert.rejects(providerRotation(http, q))
  assert.equal(allowsRead('providerRotation', q), false)
})
test('a provider app sign-in can add, renew and remove its accounts, and explains what went wrong', async () => {
  const calls: HttpRequest[] = []
  let missing = ''
  let poll: Record<string, unknown> = {
    status: 'pending',
    cli_message: 'Invalid code',
    auth_url: 'https://login.example.test/authorize',
  }
  const accounts = [
    { id: 'cred-1', label: 'Orchard', state: 'active', can_sign_in: false },
    { id: 'cred-2', label: 'Meadow', state: 'rate_limited', reset_at: 1_800_000_000, can_sign_in: true },
    { id: 'cred-3', label: 'Later', state: 'something_new' },
  ]
  const auth = new ProviderSignIns(
    async (req) => {
      calls.push(req)
      if (req.path === root)
        return {
          providers: [
            {
              id: 'demo-cli',
              flow: 'external',
              status: { logged_in: true },
              cli_login: { accounts: true },
              cli_missing: missing,
            },
          ],
        }
      if (req.path.endsWith('/start')) return { session_id: 'one', flow: 'cli_login', expires_in: 600 }
      if (req.path.endsWith('/submit')) return { ok: true, status: 'pending' }
      if (req.path.endsWith('/poll/one')) return poll
      if (req.path.endsWith('/accounts')) return { provider: 'demo-cli', accounts }
      return { ok: true }
    },
    () => 'bot',
    async () => {},
  )
  const query = { profile, provider: 'demo-cli' }
  const [card] = (await auth.run({ profile, action: 'list' })).cards!
  assert.equal(card.accounts, true)
  const listed = (await auth.run({ ...query, action: 'accounts' })).accounts!
  assert.deepEqual(
    listed.map((a) => a.id),
    ['cred-1', 'cred-2'],
  )
  assert.equal(listed[1].resetsAt, 1_800_000_000_000)

  const { login } = await auth.run({ ...query, action: 'start', version: card.version, account: 'new' })
  assert.deepEqual(calls.at(-1)?.body, { account: 'new' })
  const ticket = login!.ticket
  await auth.run({ profile, action: 'submit', ticket, code: 'wrong' })
  const waiting = await auth.run({ profile, action: 'poll', ticket })
  assert.equal(waiting.login?.message, 'Invalid code')
  assert.equal(waiting.login?.host, 'login.example.test')
  poll = { status: 'error', error_message: 'The sign-in timed out. Start it again.' }
  assert.match(
    (await auth.run({ profile, action: 'poll', ticket })).message!,
    /failed: The sign-in timed out/,
  )

  await assert.rejects(auth.run({ ...query, action: 'remove_account', account: 'cred-9' }), /changed/)
  assert.equal(
    (await auth.run({ ...query, action: 'remove_account', account: 'cred-2' })).message,
    'Account removed.',
  )
  assert.equal(calls.at(-1)?.path, root + '/demo-cli/accounts/cred-2')
  assert.equal(allowsRead('providerSignIn', { ...query, action: 'accounts' }), true)
  assert.equal(allowsRead('providerSignIn', { ...query, action: 'remove_account' }), false)

  missing = 'Install the demo app on the Hermes computer first.'
  const [blocked] = (await auth.run({ profile, action: 'list' })).cards!
  assert.equal(blocked.missing, missing)
  await assert.rejects(
    auth.run({ ...query, action: 'start', version: blocked.version }),
    /Install the demo app/,
  )
})
