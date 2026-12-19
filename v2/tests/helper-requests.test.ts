import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setImmediate } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { gatewayBinding } from '../electron/connection'
import type { Hermes } from '../electron/gateway'
import { GatewayHttpError, gatewayHttp, type GatewayHttp } from '../electron/gatewayHttp'
import { MacAccess } from '../electron/macAccess'
import { CardCapabilities } from '../electron/cardCapabilities'
import { Suggestions } from '../electron/suggestions'
import { checkPath } from '../electron/checkins'

const owner = { origin: 'http://127.0.0.1:7582', profile_id: 'fixture', instance_id: 'one' }
const profile = 'default'
const push = '/api/plugins/hermes-hq-push'

function local(t: TestContext) {
  let connection = 1
  const client = { request: async () => {} }
  const hermes = {
    client: () => client,
    connectionId: () => connection,
  } as unknown as Hermes
  const bind = () => gatewayBinding.set(hermes.client(profile), { ...owner })
  const launches: string[] = []
  // No process or network access. Exercise the actual CLI request and parser.
  const before = process.env.HQ_BOT_HERMES
  process.env.HQ_BOT_HERMES = 'fictional-helper'
  const child = t.mock.method(childProcess, 'execFile', (
    bin: string, args: string[], _options: unknown, finish: (error: null, output: string) => void,
  ) => {
    assert.equal(bin, 'fictional-helper')
    assert.deepEqual(args, ['--profile', profile, 'gateway', 'tickets', '--serve'])
    return { stdin: {
      once() {},
      end(line: string) {
        const { id, purpose } = JSON.parse(line)
        assert.equal(id, 1)
        const ticket = 'once-' + launches.push(purpose)
        const hello = { type: 'hello', protocol: 1, endpoint: { ...owner, api_origin: owner.origin } }
        queueMicrotask(() => finish(null, JSON.stringify(hello) + '\n' + JSON.stringify({ id, ok: true, ticket })))
      },
    } }
  })
  syncBuiltinESMExports()
  t.after(() => {
    if (before === undefined) delete process.env.HQ_BOT_HERMES
    else process.env.HQ_BOT_HERMES = before
    child.mock.restore()
    syncBuiltinESMExports()
  })
  return { client, hermes, bind, launches, reconnect: () => connection++, service: gatewayHttp(hermes) }
}

test('cold HTTP shares only setup and discards tickets on scope or binding changes', async t => {
  const f = local(t)
  let probes = 0
  f.client.request = async () => { probes++; await setImmediate(); f.bind() }
  const tickets = new Set<string>()
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, owner.origin + '/api/profiles')
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    const ticket = new Headers(init.headers).get('x-hermes-gateway-ticket')
    assert.ok(ticket && !tickets.has(ticket))
    tickets.add(ticket)
    return Response.json({ ok: true })
  })
  const q = { profile, path: '/api/profiles' }
  await Promise.all([f.service(q), f.service(q), f.service({ ...q, purpose: 'native-profile-registry' })])
  assert.equal(probes, 1)
  assert.deepEqual(f.launches, ['native-http', 'native-http', 'native-profile-registry'])
  assert.equal(tickets.size, 3)
  for (const change of [f.bind, f.reconnect]) {
    const pending = f.service(q)
    change()
    await assert.rejects(pending, /connection changed/)
  }
  let writable = true
  const revoked = f.service({ ...q, method: 'PUT', current: () => writable })
  writable = false
  await assert.rejects(revoked, /connection changed/)
  await assert.rejects(f.service({ ...q, current: () => false }), /connection changed/)
  await gatewayHttp(f.hermes, async () => Response.json({ ok: true }))(q)
  assert.equal(tickets.size, 3)
  assert.equal(f.launches.length, 6)
})

test('a locked device polls only with grants and responds on the next twelve-second check', async t => {
  const f = local(t)
  f.bind()
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.UTC(2026, 11, 18) })
  const requests: object[] = []
  const results: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body || '{}'))
    if (url.endsWith('/pending')) return Response.json({ requests })
    if (url.includes('/results/')) results.push(body.status)
    return Response.json({ ok: true, access: body.access })
  })
  const access = new MacAccess({
    file: { read: () => undefined, write: () => {} }, http: f.service, account: 'fixture',
    approve: async () => {}, writable: () => true, visible: () => false, privacy: async () => {},
    native: async q => q.action === 'perform'
      ? { status: 'done', result: { precision: 'city', place: { city: 'Example' } } }
      : { permission: 'allowed', location: 'allowed' },
  })
  t.after(() => access.close())
  access.start()
  t.mock.timers.tick(600_000)
  assert.equal(f.launches.length, 0)
  const { revision } = await access.run({ action: 'status' })
  await access.run({ action: 'save', grants: ['location.city', 'location.locked'], revision })
  assert.equal(f.launches.length, 2) // Registration and initial check.
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(12_000)
    await setImmediate()
  }
  assert.equal(f.launches.length, 5)
  requests.push({ op: 'location.get', id: 'a'.repeat(32), profile: 'jasper', created: Date.now() / 1000, args: {} })
  t.mock.timers.tick(12_000)
  await setImmediate()
  assert.deepEqual(results, ['done'])
  assert.equal(f.launches.length, 7)
})

function deck(t: TestContext, http: GatewayHttp, scope: () => string | undefined) {
  const root = mkdtempSync(join(tmpdir(), 'hq-card-checks-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return new Suggestions(root, {
    isEncryptionAvailable: () => true,
    encryptString: v => Buffer.from(v).reverse(),
    decryptString: b => b.reverse().toString(),
  }, () => 'fixture', http, scope)
}

test('ten minutes of revisits keep Push and Proactive independent and retry only unconfirmed families', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 })
  const calls: string[] = []
  let version = '1', enabled = true
  const http: GatewayHttp = async q => {
    calls.push(q.path)
    if (q.path === push + '/status')
      return { version, draftCards: enabled, actCards: true, alertCards: true, alertCardsShown: true }
    if (q.path === push + '/asks/cards') return { ok: false }
    if (q.path === checkPath + '/status' && version === '1') throw new GatewayHttpError(404)
    if (q.path === checkPath + '/status') return { version: '0.8.0', deckCards: true }
    if (q.path.endsWith('/states')) return { states: {} }
    return { ok: true }
  }
  const scope = () => 'login'
  const suggestions = deck(t, http, scope)
  const cards = new CardCapabilities(http, scope)
  const visit = () => Promise.all([
    cards.announce(profile), suggestions.announce(profile), cards.announce(profile),
    suggestions.apply({ profile, action: 'sync' }),
  ])
  for (let minute = 0; minute < 10; minute++) {
    await visit()
    t.mock.timers.tick(60_000)
  }
  const count = (path: string) => calls.filter(c => c === path).length
  assert.equal(count(push + '/status'), 2)
  assert.equal(count(checkPath + '/status'), 2)
  assert.equal(count(push + '/drafts/cards'), 1)
  assert.equal(count(push + '/alerts/cards'), 0)
  assert.equal(count(push + '/asks/cards'), 2)
  assert.equal(count(checkPath + '/cards'), 0)
  version = '2'
  await visit()
  assert.equal(count(push + '/drafts/cards'), 2)
  assert.equal(count(checkPath + '/cards'), 1)
  enabled = false
  await assert.rejects(cards.verify(profile, 'draft'), /no longer/)
  assert.equal(count(push + '/status'), 4)
})

test('a stale status cannot acknowledge a new login, suppress opt-out checks or release a queued write', async t => {
  let scope: string | undefined = 'one'
  let resume!: () => void
  const waiting = new Promise<void>(done => { resume = done })
  const puts: string[] = []
  const http: GatewayHttp = async q => {
    if (q.method === 'PUT') puts.push(q.path)
    if (scope === 'one') await waiting
    return { ok: true, deckCards: true, draftCards: scope === 'two' }
  }
  const cards = new CardCapabilities(http, () => 'account', () => scope)
  const suggestions = deck(t, http, () => scope)
  const old = Promise.allSettled([cards.announce(profile), suggestions.announce(profile)])
  await setImmediate()
  scope = 'two'
  await cards.announce(profile)
  resume()
  await old
  assert.deepEqual(puts, [push + '/drafts/cards'])
  await suggestions.announce(profile)
  assert.deepEqual(puts, [push + '/drafts/cards', checkPath + '/cards'])
  scope = 'three'
  await assert.rejects(cards.verify(profile, 'draft'), /no longer/)
  scope = undefined
  await assert.rejects(cards.verify(profile, 'draft'), /account/)
  await suggestions.announce(profile)
  assert.equal(puts.length, 2)
})

test('an action racing first discovery cannot bypass a live opt-out', async () => {
  let release!: () => void
  const wait = new Promise<void>(done => { release = done })
  let reads = 0
  const cards = new CardCapabilities(async () => {
    if (++reads === 1) {
      await wait
      return { actCards: true, actCardsShown: true }
    }
    return { actCards: false }
  }, () => 'account')
  const first = cards.announce(profile)
  const action = cards.verify(profile, 'ask')
  release()
  await first
  await assert.rejects(action, /no longer/)
  assert.equal(reads, 2)
})

test('a late 404 from an old login does not expire a queued Hide', async t => {
  let scope = 'first'
  let attempts = 0
  const suggestions = deck(t, async q => {
    if (q.path.endsWith('/status')) return { deckCards: true, deckCardsShown: true }
    if (q.path.endsWith('/states')) return { states: {} }
    assert.equal(q.path, checkPath + '/tasks/sample/hide')
    if (++attempts === 1) {
      scope = 'second'
      throw new GatewayHttpError(404)
    }
    return { ok: true }
  }, () => scope)
  await suggestions.apply({ profile, id: 'sample', action: 'hide' })
  await assert.rejects(suggestions.apply({ profile, action: 'sync' }), /Bot changed/)
  const confirmed = await suggestions.apply({ profile, action: 'sync' })
  assert.equal(confirmed.states.sample, 'hidden')
  assert.equal(attempts, 2)
})
