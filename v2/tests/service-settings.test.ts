import test from 'node:test'
import assert from 'node:assert/strict'
import { channelSetup } from '../electron/channelSetup'
import {
  changeTool,
  editEndpoint,
  endpoints,
  lockSkill,
  saveFilters,
  serverFilters,
  skillInfo,
  toolOptions,
} from '../electron/serviceSettings'
import type { GatewayHttp, HttpRequest } from '../electron/gatewayHttp'
import { allowsRead } from '../src/shared/readOnly'

test('Telegram links are bounded to the right account, never expose credentials and require numeric grants', async () => {
  const calls: HttpRequest[] = []
  const setup = channelSetup(async (q) => {
    calls.push(q)
    if (q.path.endsWith('/start'))
      return {
        pairing_id: 'test',
        deep_link: 'https://t.me/studio?start=setup',
        expires_at: new Date(Date.now() + 60000).toISOString(),
        poll_token: 'fixture-secret-42',
      }
    if (q.path.endsWith('/apply')) return { ok: true, needs_restart: true }
    return { status: 'ready', owner_user_id: '123', bot_token: 'fixture-secret-42' }
  })
  const profile = 'studio'
  const link = await setup({ profile, action: 'start', name: 'Studio' })
  assert.ok(link.ticket)
  assert.doesNotMatch(JSON.stringify(link), /fixture-secret-42/)
  const ticket = link.ticket
  await assert.rejects(setup({ profile: 'other', action: 'status', ticket }))
  await assert.rejects(setup({ profile, action: 'apply', ticket, users: ['123'] }))
  const ready = await setup({ profile, action: 'status', ticket })
  assert.equal(ready.owner, '123')
  assert.doesNotMatch(JSON.stringify(ready), /fixture-secret-42/)
  await assert.rejects(setup({ profile, action: 'apply', ticket, users: ['*'] }))
  await setup({ profile, action: 'apply', ticket, users: ['123', '123'] })
  assert.deepEqual(calls.at(-1)?.body, { profile, allowed_user_ids: ['123'] })
  await assert.rejects(setup({ profile, action: 'status', ticket }))
  assert.equal(allowsRead('channelSetup', {}), false)
})
test('endpoint discovery, saved keys and changed destinations stay separate', async () => {
  const calls: HttpRequest[] = []
  const api: GatewayHttp = async (q) => {
    calls.push(q)
    if (q.method === 'POST') return { ok: true, models: ['alpha'] }
    return {
      endpoints: [
        {
          id: 'studio',
          name: 'Studio',
          model: 'writer',
          base_url: 'https://studio.example/v1',
          has_api_key: true,
          api_key_preview: 'secret',
        },
      ],
    }
  }
  const profile = 'paper'
  const [before] = await endpoints(api, { profile })
  assert.doesNotMatch(JSON.stringify(before), /secret/)
  const q = { profile, before, endpoint: before, test: false }
  await assert.rejects(editEndpoint(api, { ...q, endpoint: { ...before, url: 'https://elsewhere.example' } }))
  await assert.rejects(
    editEndpoint(api, { ...q, endpoint: { ...before, url: 'https://someone:private@studio.example' } }),
  )
  await assert.rejects(editEndpoint(api, { ...q, before: { ...before, model: 'old' } }))
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0)
  assert.deepEqual(await editEndpoint(api, { ...q, test: true }), { url: before.url, models: ['alpha'], details: [] })
  assert.equal(calls.at(-1)?.path, '/api/providers/custom-endpoints/validate')
  await editEndpoint(api, q)
  assert.equal(calls.at(-1)?.profile, profile)
  const save = calls.at(-2)
  assert.equal(save?.method, 'POST')
  assert.doesNotMatch(JSON.stringify(save?.body), /secret|api_key/)
  assert.equal(calls.at(-1)?.path, '/api/providers/custom-endpoints')
  assert.equal(calls.at(-1)?.method ?? 'GET', 'GET')
  assert.equal(allowsRead('editEndpoint', q), false)
})
test('toolset writes require current choices and keys on the selected provider', async () => {
  const sent: HttpRequest[] = []
  const api: GatewayHttp = async (q) => {
    if (q.method === 'PUT') {
      sent.push(q)
      return { ok: true, name: 'web', saved: ['SEARCH_KEY'] }
    }
    if (q.path.endsWith('/models')) return { models: [{ id: 'alpha' }] }
    return {
      name: 'web',
      providers: [
        { name: 'Search', is_active: true, env_vars: [{ key: 'SEARCH_KEY', is_set: true, value: 'hidden' }] },
      ],
    }
  }
  const base = { name: 'web', profile: 'studio', provider: 'Search', active: 'Search' }
  assert.doesNotMatch(JSON.stringify(await toolOptions(api, base)), /hidden/)
  await assert.rejects(changeTool(api, { ...base, kind: 'env', key: 'OTHER_KEY', value: 'private' }))
  await assert.rejects(changeTool(api, { ...base, kind: 'model', model: 'unknown' }))
  await assert.rejects(changeTool(api, { ...base, active: 'Other', kind: 'provider' }))
  await changeTool(api, { ...base, kind: 'model', model: 'alpha' })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].path, '/api/tools/toolsets/web/model')
  assert.equal(allowsRead('changeTool', {}), false)
})
test('skill locking is separate from enablement and MCP filters refuse stale overwrites', async () => {
  const sent: HttpRequest[] = []
  const api: GatewayHttp = async (q) => {
    if (q.method === 'PUT') {
      sent.push(q)
      return { ok: true, name: 'notebook', locked: true }
    }
    if (q.path === '/api/skills')
      return { items: [{ name: 'notebook', locked: false, usage: 2, enabled: true }] }
    return { servers: [{ name: 'notebook', tools: { include: ['read'] }, env: { TOKEN: 'hidden' } }] }
  }
  const base = { profile: 'studio', name: 'notebook' }
  assert.equal((await skillInfo(api, base)).usage, 2)
  await lockSkill(api, { ...base, locked: true })
  assert.deepEqual(sent[0].body, { name: 'notebook', locked: true })
  const before = await serverFilters(api, base)
  assert.deepEqual(before, { include: ['read'] })
  await assert.rejects(saveFilters(api, { ...base, before: {}, next: {} }))
  await assert.rejects(saveFilters(api, { ...base, before, next: { include: ['read'], exclude: ['read'] } }))
  await saveFilters(api, { ...base, before, next: { exclude: ['write'] } })
  assert.equal(sent[1].path, '/api/mcp/servers/notebook/tools')
  assert.equal(allowsRead('saveFilters', {}), false)
  assert.equal(allowsRead('lockSkill', {}), false)
})

import { browserCloud } from '../electron/cloudBrowser'
test('Browser cloud keeps keys private and requires a current account scope and a confirmed write', async () => {
  const writes: unknown[] = []
  const http: GatewayHttp = async (q) => {
    assert.equal(q.profile, 'default')
    if (q.path.endsWith('/health'))
      return { protocol: 3, installed: true, features: { cloud: true, cloud_all: true } }
    if (q.method === 'POST') writes.push(q.body)
    return {
      schema: 'hermes-hq-browser.cloud.v1',
      key_set: true,
      key: 'fixture-private',
      all: q.method === 'POST',
      skipped: ['studio'],
    }
  }
  const before = await browserCloud(http)
  assert.deepEqual(before, { keySet: true, all: false, canApplyAll: true, skipped: ['studio'] })
  assert.equal(allowsRead('browserCloud', {}), true)
  const edit = { kind: 'all' as const, before, enabled: true }
  assert.equal(allowsRead('browserCloud', { edit }), false)
  await assert.rejects(browserCloud(http, { ...edit, before: { ...before, keySet: false } }), /changed/)
  assert.deepEqual(await browserCloud(http, edit), { ...before, all: true })
  assert.deepEqual(writes, [{ all: true }])
  await assert.rejects(browserCloud(http, { before, kind: 'forget' }), /verify/)
})

import { BoardEvents } from '../electron/boardEvents'
import { EventEmitter } from 'node:events'
import type WS from 'ws'
test('Kanban signals invalidate only the visible board and never forward raw event data', async () => {
  const seen: string[] = []
  const sockets: EventEmitter[] = []
  const stream = new BoardEvents(
    async (path, _, params) => {
      assert.equal(path, '/api/plugins/kanban/events')
      assert.deepEqual(params, { board: sockets.length ? 'second' : 'first' })
      const socket = Object.assign(new EventEmitter(), { terminate() {} })
      sockets.push(socket)
      return socket as unknown as WS
    },
    (board) => seen.push(board),
  )
  await assert.rejects(stream.watch('../other'))
  await stream.watch('first')
  const packet = JSON.stringify({ events: [{ body: 'private' }] })
  sockets[0].emit('message', packet, false)
  await stream.watch('second')
  sockets[0].emit('message', packet, false)
  sockets[1].emit('message', '{}', false)
  sockets[1].emit('message', packet, false)
  sockets[1].emit('message', packet, false)
  await new Promise((resolve) => setTimeout(resolve, 330))
  stream.close()
  assert.deepEqual(seen, ['second'])
})

import { providerPool } from '../electron/providerPool'
test('provider pools mask secrets, reject stale indices and preserve provider-managed entries', async () => {
  const writes: HttpRequest[] = []
  const http: GatewayHttp = async (q) => {
    assert.equal(q.profile, 'studio')
    if (q.method) {
      writes.push(q)
      return { ok: true, provider: 'studio' }
    }
    return {
      providers: [
        {
          provider: 'studio',
          entries: [
            {
              index: 1,
              id: 'first',
              label: 'Work',
              source: 'manual',
              auth_type: 'api_key',
              access_token: 'fixture-private',
              token_preview: 'fixture-private',
            },
            { index: 2, id: 'second', label: 'Studio', source: 'oauth', auth_type: 'oauth' },
          ],
        },
      ],
    }
  }
  const profile = 'studio'
  const rows = await providerPool(http, { profile })
  assert.doesNotMatch(JSON.stringify(rows), /fixture-private/)
  const edit = { kind: 'remove' as const, provider: 'studio', index: 1, id: 'first' }
  assert.equal(allowsRead('providerPool', { profile, edit }), false)
  await assert.rejects(providerPool(http, { profile, edit: { ...edit, id: 'other' } }), /changed/)
  await assert.rejects(providerPool(http, { profile, edit: { ...edit, index: 2, id: 'second' } }), /changed/)
  await providerPool(http, { profile, edit })
  assert.equal(writes.length, 1)
  assert.equal(writes[0].path, '/api/credentials/pool/studio/1')
  assert.equal(writes[0].method, 'DELETE')
})

test('Kanban event recovery obtains a fresh ticket, catches up once and stops on board change', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1820000000000 })
  const calls: string[] = []
  const changes: string[] = []
  const sockets: EventEmitter[] = []
  const stream = new BoardEvents(
    async (_path, _limit, params) => {
      calls.push(params!.board)
      if (calls.length === 2) throw Error('Gateway reconnecting')
      const socket = Object.assign(new EventEmitter(), {
        terminate() {
          socket.emit('close')
        },
      })
      sockets.push(socket)
      return socket as unknown as WS
    },
    (board) => changes.push(board),
  )
  await stream.watch('books')
  sockets[0].emit('open')
  sockets[0].emit('close')
  t.mock.timers.tick(500)
  await Promise.resolve()
  assert.deepEqual(calls, ['books', 'books'])
  t.mock.timers.tick(1500)
  await Promise.resolve()
  sockets[0].emit('message', JSON.stringify({ events: [{}] }), false)
  sockets[1].emit('open')
  t.mock.timers.tick(31000)
  assert.deepEqual(changes, ['books'])
  sockets[1].emit('close')
  t.mock.timers.tick(500)
  await Promise.resolve()
  assert.equal(sockets.length, 3)
  sockets[2].emit('close')
  await stream.watch('ink')
  sockets[3].emit('open')
  t.mock.timers.tick(30000)
  assert.deepEqual(calls, ['books', 'books', 'books', 'books', 'ink'])
  sockets[3].emit('close')
  stream.close()
  t.mock.timers.tick(30000)
  assert.equal(calls.length, 5)
  assert.deepEqual(changes, ['books'])
})

test('an unavailable Kanban plugin cannot loop retries or retain a late socket after teardown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let attempts = 0
  let terminated = 0
  const stream = new BoardEvents(
    async () => {
      if (++attempts <= 5) throw Error('Plugin unavailable')
      return Object.assign(new EventEmitter(), {
        terminate() {
          terminated++
        },
      }) as unknown as WS
    },
    () => assert.fail('No board is active'),
  )
  await assert.rejects(stream.watch('studio'), /unavailable/)
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(20000)
    await Promise.resolve()
  }
  assert.equal(attempts, 5)
  const starting = stream.watch('studio')
  stream.close()
  await starting
  assert.equal(terminated, 1)
})
