import assert from 'node:assert/strict'
import test from 'node:test'
import { LinkWallet } from '../electron/linkWallet'
import { McpAccounts } from '../electron/mcpAccounts'
import { mcpCallback } from '../electron/mcpCallback'

function hold() {
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return { ready, release }
}

function linkFixture() {
  const state = {
    owner: 'account-one',
    account: 'first',
    page: 'https://app.link.com/device/setup?code=fictional-a',
    phrase: 'moss ladder',
    job: 'mock-job',
    phase: 'authorize',
    authenticated: false,
    openFails: false,
    delay: undefined as Promise<void> | undefined,
  }
  const opened: string[] = [],
    writes: string[] = []
  const wallet = new LinkWallet(
    async (q) => {
      assert.equal(q.profile, 'default')
      assert.equal(q.includeDefaultProfile, true)
      if (q.method !== 'GET') writes.push(q.method + ' ' + q.path)
      if (q.path.endsWith('/add-card')) return { url: state.page }
      if (q.path.includes('/connect')) {
        await state.delay
        return { job: state.job, state: state.phase, phrase: state.phrase, verification_url: state.page }
      }
      if (q.method === 'DELETE') state.authenticated = false
      return {
        authenticated: state.authenticated,
        account_id: state.account,
        can_install: true,
        supported: true,
        cards: state.authenticated ? [{ id: 'private-mock', brand: 'visa', last4: '1234' }] : [],
      }
    },
    () => state.owner,
    async (url) => {
      if (state.openFails) throw Error('fictional-secret')
      opened.push(url)
    },
  )
  const status = async () => (await wallet.run({ action: 'status' })).wallet!
  const connect = async () =>
    (await wallet.run({ action: 'connect', revision: (await status()).revision })).job!
  return { wallet, state, opened, writes, status, connect }
}

test('identical Link summaries cannot authorize a change in a different gateway, wallet or session', async () => {
  const { wallet, state, status, writes } = linkFixture()
  state.authenticated = true
  const first = await status()
  assert.doesNotMatch(JSON.stringify(first), /private-mock|account-one|first/)
  const old = { action: 'disconnect', revision: first.revision } as const
  state.owner = 'account-two'
  await assert.rejects(wallet.run(old), /changed/)
  state.owner = 'account-one'
  state.account = 'second'
  await assert.rejects(wallet.run(old), /changed/)
  state.account = 'first'
  wallet.clear()
  await assert.rejects(wallet.run(old), /changed/)
  assert.deepEqual(writes, [])
})

test('Link checks its current device page, blocks duplicate opens and resumes only an unchanged review', async () => {
  const { wallet, state, connect, opened, writes } = linkFixture()
  const job = await connect()
  assert.doesNotMatch(JSON.stringify(job), /mock-job|fictional-a/)
  const open = { action: 'open', ticket: job.ticket, host: job.host!, phrase: job.phrase! } as const
  await assert.rejects(wallet.run({ ...open, host: 'example.test' }))
  await assert.rejects(wallet.run({ ...open, phrase: 'another phrase' }))
  state.page = 'https://app.link.com/device/setup?code=fictional-b'
  await assert.rejects(wallet.run(open), /changed/)
  assert.deepEqual(opened, [])
  const current = (await wallet.run({ action: 'poll', ticket: job.ticket })).job!
  assert.notEqual(current.ticket, job.ticket)
  await assert.rejects(wallet.run(open))
  const review = { ...open, ticket: current.ticket }
  state.openFails = true
  await assert.rejects(wallet.run(review), (e) => !String(e).includes('fictional-secret'))
  state.openFails = false
  const results = await Promise.allSettled([wallet.run(review), wallet.run(review)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  await assert.rejects(wallet.run(review))
  await wallet.run({ action: 'poll', ticket: current.ticket })
  await assert.rejects(wallet.run(review))
  assert.deepEqual(opened, [state.page])
  assert.equal(writes.length, 1)
  state.phase = 'done'
  const ended = await wallet.run({ action: 'poll', ticket: current.ticket })
  assert.match(ended.message!, /not confirmed/)
  await assert.rejects(wallet.run(review))
})

test('closing an interrupted Link poll invalidates its late reply and the previous website', async () => {
  const { wallet, state, connect, opened } = linkFixture()
  const job = await connect()
  const gate = hold()
  state.delay = gate.ready
  const late = wallet.run({ action: 'poll', ticket: job.ticket })
  await wallet.run({ action: 'close', ticket: job.ticket })
  gate.release()
  await assert.rejects(late, /changed/)
  await assert.rejects(
    wallet.run({ action: 'open', ticket: job.ticket, host: job.host!, phrase: job.phrase! }),
  )
  assert.deepEqual(opened, [])
})

test('a different wallet arriving during setup cannot receive a previously reviewed Link handoff', async () => {
  const { wallet, state, connect, opened } = linkFixture()
  const job = await connect()
  const open = { action: 'open', ticket: job.ticket, host: job.host!, phrase: job.phrase! } as const
  state.account = 'different-wallet'
  await assert.rejects(wallet.run(open), /changed/)
  state.account = 'first'
  await assert.rejects(wallet.run(open), /changed/)
  assert.deepEqual(opened, [])
})

test('a payment approval is never a wallet management or setup URL', async () => {
  const { wallet, state, status, connect, opened } = linkFixture()
  state.page = 'https://app.link.com/activity/approve/fictional'
  await assert.rejects(connect())
  state.authenticated = true
  await assert.rejects(wallet.run({ action: 'manage', revision: (await status()).revision }))
  assert.deepEqual(opened, [])
})

test('a Link review that elapsed during sleep cannot open the prior device page', async (t) => {
  const { wallet, connect, opened } = linkFixture()
  const job = await connect()
  const wake = Date.now() + 900001
  t.mock.method(Date, 'now', () => wake)
  await assert.rejects(
    wallet.run({ action: 'open', ticket: job.ticket, host: job.host!, phrase: job.phrase! }),
  )
  await assert.rejects(wallet.run({ action: 'poll', ticket: job.ticket }))
  assert.deepEqual(opened, [])
})

function connectorFixture() {
  const state = {
    owner: 'one',
    url: 'https://willow.example.test',
    redirect: '',
    session: 'synthetic-session',
    callbackSession: 'synthetic-session',
    pollSession: 'synthetic-session',
    accepted: true,
    signedIn: false,
    status: 'pending',
    registryStatus: 'ready',
    pollOk: true,
    failOpen: false,
    block: undefined as Promise<void> | undefined,
  }
  const calls: string[] = [],
    opened: string[] = []
  const accounts = new McpAccounts(
    async (profile, method, body) => {
      assert.equal(body.profile, profile)
      calls.push(method)
      if (method === 'mcp.servers.list')
        return {
          servers: [
            {
              name: 'willow',
              source: 'config',
              auth: 'oauth',
              url: state.url,
              enabled: true,
              oauth_tokens_present: state.signedIn,
              status: state.registryStatus,
            },
          ],
        }
      if (method === 'mcp.servers.oauth.start') {
        state.redirect = String(body.client_redirect_uri)
        assert.match(state.redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
        return {
          ok: true,
          session_id: state.session,
          auth_url:
            'https://login.example.test/allow?state=demo-return&redirect_uri=' +
            encodeURIComponent(state.redirect),
        }
      }
      if (method === 'mcp.servers.oauth.callback') {
        assert.equal(body.session_id, state.session)
        return { ok: state.accepted, session_id: state.callbackSession }
      }
      if (method === 'mcp.servers.oauth.poll') {
        await state.block
        return { ok: state.pollOk, status: state.status, session_id: state.pollSession }
      }
      if (method === 'mcp.servers.oauth.cancel') return { ok: true }
      throw Error('Unexpected connector change')
    },
    async () => {
      throw Error('Unexpected connector HTTP')
    },
    () => state.owner,
    async (url) => {
      if (state.failOpen) throw Error('hidden-fixture')
      opened.push(url)
    },
  )
  const profile = 'default'
  const list = async () => (await accounts.run({ profile, action: 'list' })).index!
  const start = async () => {
    const index = await list()
    const login = (await accounts.run({ action: 'start', name: 'willow', profile, revision: index.revision }))
      .login!
    const { ticket, host } = login
    const open = () => accounts.run({ action: 'open', host, profile, ticket })
    const poll = () => accounts.run({ action: 'poll', profile, ticket })
    const cancel = () => accounts.run({ action: 'cancel', profile, ticket })
    return { login, open, poll, cancel }
  }
  const callback = (value = 'code=fake') =>
    fetch(state.redirect + '?state=demo-return&' + value, { redirect: 'error' })
  return { accounts, state, calls, opened, start, list, callback }
}

test('connector install and remove are default-wallet actions, even when two profiles have the same server index', async (t) => {
  const { accounts, list, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const index = await list()
  await assert.rejects(
    accounts.run({ action: 'start', profile: 'other', name: 'willow', revision: index.revision }),
  )
  const other = (await accounts.run({ profile: 'other', action: 'list' })).index!
  await assert.rejects(accounts.run({ action: 'shop', profile: 'other', revision: other.revision }))
  await assert.rejects(
    accounts.run({ action: 'removeShop', profile: 'other', name: 'willow', revision: other.revision }),
  )
  assert.ok(calls.every((m) => m === 'mcp.servers.list'))
})

test('changing accounts closes the original listener and the old ticket cannot be revived', async (t) => {
  const { accounts, state, start, callback, calls, opened } = connectorFixture()
  t.after(() => accounts.clear())
  const { open, poll } = await start()
  state.owner = 'two'
  await assert.rejects(open())
  await assert.rejects(poll())
  state.owner = 'one'
  await assert.rejects(open())
  await assert.rejects(callback())
  assert.deepEqual(opened, [])
  assert.equal(calls.filter((m) => m.endsWith('cancel') || m.endsWith('callback')).length, 0)
  const fresh = await start()
  await fresh.cancel()
})

test('a browser callback requires explicit consent and cannot be reused after a refusal', async (t) => {
  const { accounts, state, start, callback, calls, opened } = connectorFixture()
  t.after(() => accounts.clear())
  const { login, open, poll, cancel } = await start()
  assert.doesNotMatch(JSON.stringify(login), /synthetic-session|demo-return/)
  assert.equal((await callback()).status, 400)
  assert.ok((await poll()).login)
  assert.equal(calls.filter((m) => m.endsWith('callback') || m.endsWith('poll')).length, 0)
  state.failOpen = true
  await assert.rejects(open(), (e) => !String(e).includes('hidden-fixture'))
  assert.equal((await callback()).status, 400)
  state.failOpen = false
  const results = await Promise.allSettled([open(), open()])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(opened.length, 1)
  // Someone who closed the page can open the same one again; a failed try leaves the first page usable.
  state.failOpen = true
  await assert.rejects(open())
  state.failOpen = false
  await open()
  assert.equal(new Set(opened).size, 1)
  assert.equal((await callback('error=access_denied')).status, 200)
  await assert.rejects(open())
  state.status = 'approved'
  state.signedIn = true
  assert.match((await poll()).message!, /not approved/)
  await assert.rejects(callback())
  await assert.rejects(cancel())
  assert.equal(calls.filter((m) => m.endsWith('cancel')).length, 1)
})

test('a connector change between setup and consent cannot launch an old sign-in', async (t) => {
  const { accounts, state, start, opened, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const { open } = await start()
  state.url = 'https://other.example.test'
  await assert.rejects(open(), /changed/)
  assert.deepEqual(opened, [])
  assert.equal(calls.filter((m) => m.endsWith('callback')).length, 0)
})

test('an account connected in another window cannot receive the pending grant', async (t) => {
  const { accounts, state, start, opened, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const { open } = await start()
  state.signedIn = true
  await assert.rejects(open(), /changed/)
  assert.deepEqual(opened, [])
  assert.equal(calls.filter((m) => m.endsWith('callback')).length, 0)
})

test('a browser return after sleep cannot beat the sign-in expiry timer', async (t) => {
  const { accounts, start, calls, callback } = connectorFixture()
  t.after(() => accounts.clear())
  const { open, poll } = await start()
  await open()
  const wake = Date.now() + 600001
  t.mock.method(Date, 'now', () => wake)
  assert.equal((await callback()).status, 400)
  await assert.rejects(poll(), /changed/)
  await assert.rejects(callback())
  assert.equal(calls.filter((m) => m.endsWith('callback')).length, 0)
})

test('a mismatched callback session cannot grant a connector, even if a later poll says approved', async (t) => {
  const { accounts, state, start, callback, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const { open, poll } = await start()
  await open()
  state.callbackSession = 'a-different-session'
  state.status = 'approved'
  state.signedIn = true
  assert.equal((await callback()).status, 200)
  const result = await poll()
  assert.match(result.message!, /could not accept/)
  assert.equal(calls.filter((m) => m.endsWith('cancel')).length, 1)
})

test('an explicit refusal from the gateway closes the flow and cannot be overturned by a late poll', async (t) => {
  const { accounts, state, start, callback, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const { open, poll } = await start()
  await open()
  assert.equal((await callback()).status, 200)
  state.status = 'declined'
  state.pollOk = false
  assert.match((await poll()).message!, /not approved/)
  state.status = 'approved'
  state.pollOk = true
  state.signedIn = true
  await assert.rejects(poll())
  assert.equal(calls.filter((m) => m.endsWith('cancel')).length, 1)
})

test('interrupted sign-in stays pending until this flow and the installed connector both confirm it', async (t) => {
  const { accounts, state, start, callback, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const { open, poll } = await start()
  await open()
  state.status = 'approved'
  assert.ok((await poll()).login)
  assert.equal((await callback()).status, 200)
  const waiting = await poll()
  assert.ok(waiting.login)
  assert.equal(waiting.message, undefined)
  state.signedIn = true
  state.registryStatus = 'failed'
  assert.ok((await poll()).login)
  state.registryStatus = 'connected'
  assert.equal((await poll()).message, 'Signed in to willow.')
  await assert.rejects(poll())
  assert.equal(calls.filter((m) => m.endsWith('callback')).length, 1)
  assert.equal(calls.filter((m) => m.endsWith('oauth.start')).length, 1)
})

test('cancelling during a delayed poll wins over an approved response and closes the callback', async (t) => {
  const { accounts, state, start, callback, calls } = connectorFixture()
  t.after(() => accounts.clear())
  const { open, poll, cancel } = await start()
  await open()
  assert.equal((await callback()).status, 200)
  const delayed = hold()
  state.block = delayed.ready
  state.status = 'approved'
  const late = poll()
  await new Promise<void>((resolve) => setImmediate(resolve))
  await cancel()
  delayed.release()
  await assert.rejects(late, /changed/)
  await assert.rejects(callback())
  assert.equal(calls.filter((m) => m.endsWith('cancel')).length, 1)
})

test('callback fields must be singular and nonempty, and binding cannot replace an active review', async (t) => {
  const values: unknown[] = []
  const listener = await mcpCallback(0, (value) => values.push(value))
  t.after(() => listener.close())
  const base = 'https://login.example.test/?redirect_uri=' + encodeURIComponent(listener.redirect)
  listener.bind(base + '&state=original')
  assert.throws(() => listener.bind(base + '&state=other'))
  for (const query of ['code=&error=refused', 'error=&code=fake', 'code=%20', 'code=a&iss=&iss=b']) {
    const response = await fetch(listener.redirect + '?state=original&' + query)
    assert.equal(response.status, 400)
  }
  assert.deepEqual(values, [])
  const response = await fetch(listener.redirect + '?state=original&error=refused')
  assert.equal(response.status, 200)
  assert.deepEqual(values, [{ state: 'original', error: 'refused' }])
})
