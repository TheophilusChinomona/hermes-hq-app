import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Composio } from '../electron/composio'
import { ComposioApi, sessionId, serviceLink, type Project } from '../electron/composioApi'
import { ComposioGateway } from '../electron/composioGateway'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'
import { allowsRead } from '../src/shared/readOnly'
import { errorText } from '../src/shared/identity'
import { errorWords } from '../src/shared/errorWords'
import { filterApps, suggestions } from '../src/components/composioCatalog'
const secret = 'EXAMPLE_ONLY_COMPOSIO'
const url = 'https://backend.composio.dev/tool_router/v3/trs_one/mcp'
const p: Project = {
  key: secret,
  label: 'Example',
  multi: true,
  url,
  userId: 'user',
  sessionId: 'trs_one',
  allBots: false,
  identity: 'one',
}
test('Composio refuses untrusted API links and a mismatched project session', async () => {
  for (const address of [
    'https://evilcomposio.dev/test',
    'https://host:pass@composio.dev',
    'http://backend.composio.dev',
    'https://composio.dev.example.com/abc',
  ])
    assert.throws(() => serviceLink(address))
  assert.equal(sessionId(url), 'trs_one')
  assert.equal(sessionId(url + '?key=private'), undefined)
  const api = new ComposioApi(async (input, init) => {
    assert.equal(String(input), 'https://backend.composio.dev/api/v3.1/tool_router/session/trs_one')
    assert.equal(init?.redirect, 'error')
    return Response.json({ session_id: 'trs_one', mcp: { url }, config: { user_id: 'other' } })
  })
  await assert.rejects(api.verify(secret, p), /does not match/)
  assert.ok(!allowsRead('composio', { action: 'access' }))
})
test('Composio can find every bundled entry by initial and search beyond the eight suggestions', () => {
  const apps = suggestions('', false)
  const popular = suggestions('', true)
  assert.equal(popular.length, 8)
  assert.ok(popular.every((app) => !!app.name && !!app.description))
  assert.ok(apps.length > 2000)
  const grouped = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'].flatMap((letter) =>
    filterApps(apps, 'All apps', letter, 'asc'),
  )
  assert.equal(grouped.length, apps.length)
  assert.equal(new Set(grouped.map((app) => app.slug)).size, apps.length)
  assert.equal(suggestions('  zOtErO ', false)[0].slug, 'zotero')
  assert.equal(suggestions('zoho_calendar', false)[0].name, 'Zoho Calendar')
  assert.equal(suggestions('shared folders', false)[0].slug, 'googledrive')
  assert.deepEqual(suggestions('made-up-company-no-match', false), [])
})

test('Composio combines connection filters with alphabetical order without changing the original order', () => {
  const [a, b, c] = suggestions('', true)
  const apps = [
    { ...a, name: 'Export 10', status: 'EXPIRED' },
    { ...b, name: 'Export 2', status: 'ACTIVE' },
    { ...c, name: 'Free', noAuth: true },
  ]
  assert.deepEqual(filterApps(apps, 'Connected', 'E', 'asc'), [apps[1], apps[0]])
  assert.deepEqual(filterApps(apps, 'All apps', '', 'desc'), [apps[2], apps[0], apps[1]])
  assert.deepEqual(filterApps(apps, 'No sign-in', '', ''), [apps[2]])
  assert.deepEqual(filterApps(apps, 'Not connected', 'E', ''), [])
  assert.deepEqual(filterApps(apps, 'All apps', '', ''), apps)
})

async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw Error('Expected the request to fail.')
}
function example(catalog?: (query: URLSearchParams) => Response) {
  const data = {
    value: undefined as Project | undefined,
    record: null as unknown,
    version: 0,
    managed: false,
    all: ['default', 'ivy'],
    approve: 0,
    addCalls: [] as string[],
    puts: [] as string[],
    deletes: [] as string[],
    revealAttempts: [] as string[],
    reveals: [] as string[],
    revealsByProfile: new Map<string, number>(),
    revealTimes: [] as number[],
    revealLimit: 5,
    revealWindowMs: 30000,
    now: Date.now(),
    failAdds: new Map<string, JsonRpcGatewayError>(),
    addErrors: new Map<string, unknown>(),
    lagAdds: new Map<string, number>(),
    neverAdd: new Set<string>(),
    failErase: new Set<string>(),
    slowAdds: new Map<string, number>(),
    listDelays: new Map<string, number>(),
    concurrent: new Set<string>(),
    wrongPut: new Map<string, string>(),
    landOnPut: new Set<string>(),
    onReveal: undefined as ((profile: string) => void) | undefined,
  }
  const env = new Map<string, string>(),
    servers = new Map<string, Record<string, unknown>>(),
    pending = new Map<string, Record<string, unknown>>(),
    calls: string[] = []
  const gateway = new ComposioGateway(
    async (profile, method, q) => {
      calls.push(method)
      if (method === 'profiles.list')
        return {
          profiles: data.all.map((name) => ({
            name,
            ui_meta: { 'dispatch-composio': data.record },
            ui_meta_revisions: { 'dispatch-composio': data.version },
          })),
        }
      if (method === 'profiles.configure') {
        assert.equal(
          (q.ui_meta_expected_revisions as Record<string, number>)['dispatch-composio'],
          data.version,
        )
        assert.doesNotMatch(JSON.stringify(q), /EXAMPLE_ONLY/)
        data.record = (q.ui_meta as Record<string, unknown>)['dispatch-composio']
        data.version++
        return { applied: { ui_meta: true } }
      }
      if (method === 'mcp.servers.list') {
        if (data.listDelays.has(profile) && servers.has(profile))
          await new Promise((resolve) => setTimeout(resolve, data.listDelays.get(profile)))
        if (data.lagAdds.has(profile) && pending.has(profile)) {
          const left = data.lagAdds.get(profile)!
          if (left > 0) {
            data.lagAdds.set(profile, left - 1)
            return { servers: [] }
          }
          servers.set(profile, pending.get(profile)!)
          pending.delete(profile)
        }
        if (data.neverAdd.has(profile) && pending.has(profile)) return { servers: [] }
        return { servers: servers.has(profile) ? [servers.get(profile)] : [] }
      }
      if (method === 'mcp.servers.add') {
        assert.deepEqual(q.config, { url, headers: { 'x-api-key': '${COMPOSIO_API_KEY}' } })
        data.addCalls.push(profile)
        const delay = data.slowAdds.get(profile)
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
        if (data.addErrors.has(profile)) throw data.addErrors.get(profile)
        const refused = data.failAdds.get(profile)
        const row = { name: 'composio', url, enabled: true, source: 'config' }
        if (refused) {
          if (data.concurrent.has(profile)) servers.set(profile, row)
          throw refused
        }
        if (data.lagAdds.has(profile) || data.neverAdd.has(profile)) pending.set(profile, row)
        else {
          pending.delete(profile)
          servers.set(profile, row)
        }
        return { ok: true }
      }
      if (method === 'mcp.servers.remove') {
        servers.delete(profile)
        return { ok: true, removed: true }
      }
      if (method === 'reload.mcp') return { ok: true }
      throw Error('Unknown operation')
    },
    async (q) => {
      if (q.method === 'PUT') {
        data.puts.push(q.profile)
        env.set(q.profile, data.wrongPut.get(q.profile) ?? (q.body as { value: string }).value)
        if (data.landOnPut.has(q.profile)) servers.set(q.profile, { name: 'composio', url, enabled: true, source: 'config' })
        return { ok: true }
      }
      if (q.method === 'DELETE') {
        data.deletes.push(q.profile)
        if (data.failErase.has(q.profile)) return { ok: false }
        env.delete(q.profile)
        return { ok: true }
      }
      if (q.path === '/api/env/reveal') {
        data.revealAttempts.push(q.profile)
        data.revealsByProfile.set(q.profile, (data.revealsByProfile.get(q.profile) ?? 0) + 1)
        data.revealTimes = data.revealTimes.filter((t) => t > data.now - data.revealWindowMs)
        if (data.revealTimes.length >= data.revealLimit)
          throw new GatewayHttpError(429, 'Too many reveal requests. Try again shortly.')
        data.revealTimes.push(data.now)
        data.reveals.push(q.profile)
        data.onReveal?.(q.profile)
        return { value: env.get(q.profile) }
      }
      const value = env.get(q.profile) ?? ''
      const mask = value.length < 12 ? '***' : value.slice(0, 4) + '...' + value.slice(-4)
      return {
        COMPOSIO_API_KEY: {
          is_set: env.has(q.profile),
          channel_managed: data.managed,
          ...(env.has(q.profile) ? { redacted_value: '«redacted:' + mask + '»' } : {}),
        },
      }
    },
    (id) => id,
  )
  const api = new ComposioApi(async (_raw, init) => {
    assert.ok([secret, secret + '_NEW'].includes(new Headers(init?.headers).get('x-api-key')!))
    const endpoint = new URL(String(_raw))
    if (catalog && endpoint.pathname.endsWith('/toolkits')) return catalog(endpoint.searchParams)
    if (init?.method === 'POST')
      return Response.json({
        session_id: 'trs_one',
        mcp: { url },
        config: { user_id: JSON.parse(String(init.body)).user_id },
      })
    return Response.json({
      session_id: 'trs_one',
      mcp: { url },
      config: { user_id: (data.record as Project).userId },
    })
  })
  const service = new Composio(
    gateway,
    api,
    {
      read: () => data.value,
      write: (v) => {
        data.value = v
      },
      clear: () => {
        data.value = undefined
      },
      check: () => {},
    },
    async () => {
      data.approve++
    },
    async () => {},
    () => true,
  )
  const state = async () => (await service.run({ action: 'status' })).state!
  const connect = async () => {
    await service.run({ action: 'setup', label: 'Example', key: secret, revision: (await state()).revision })
    return state()
  }
  const access = async (changes: Record<string, boolean>, all = false) =>
    service.run({ action: 'access', revision: (await state()).revision, changes, all })
  return { calls, servers, env, pending, connect, state, access, data, service, api }
}

test('Composio scans in bounded batches and preserves query and connection scope on every page', async () => {
  const visited: string[] = []
  const { connect, service } = example((q) => {
    assert.equal(q.get('search'), 'Drive')
    assert.equal(q.get('is_connected'), 'true')
    const cursor = q.get('cursor') || '0'
    visited.push(cursor)
    return Response.json({ items: [{ slug: 'drive' + cursor }], next_cursor: String(Number(cursor) + 1) })
  })
  const { revision } = await connect()
  const { catalog } = await service.run({
    action: 'catalog',
    revision,
    search: 'Drive',
    connected: true,
    scan: true,
  })
  assert.deepEqual(visited, ['0', '1', '2', '3', '4'])
  assert.equal(catalog?.next, '5')
  assert.equal(catalog?.results.length, 5)
})
test('Composio stops a scan when the service repeats a cursor', async () => {
  const { connect, service } = example(() => Response.json({ items: [], next_cursor: 'again' }))
  const { revision } = await connect()
  await assert.rejects(service.run({ action: 'catalog', revision, scan: true }), /repeated a page/)
})
test('Composio shares only the v1 session record, grants Bot access separately, imports with approval and revokes cleanly', async () => {
  const { data, env, servers, service, state, connect, access } = example()
  const view = await connect()
  assert.equal(view.linked, true)
  assert.deepEqual(Object.keys(data.record as object).sort(), ['allBots', 'sessionId', 'userId'])
  assert.doesNotMatch(JSON.stringify(view), /EXAMPLE_ONLY|trs_one/)
  assert.equal(servers.size, 0)
  await access({ ivy: true })
  assert.deepEqual([...env.keys()], ['ivy'])
  await service.run({ action: 'forget', revision: (await state()).revision })
  assert.equal((await state()).linked, false)
  await service.run({
    action: 'setup',
    profile: 'ivy',
    label: 'Restored',
    revision: (await state()).revision,
  })
  assert.equal(data.approve, 1)
  await assert.rejects(service.run({ action: 'unlink', revision: (await state()).revision }), /revoke/i)
  await access({ ivy: false })
  assert.equal(env.size, 0)
  assert.equal(servers.size, 0)
  await service.run({ action: 'unlink', revision: (await state()).revision })
  assert.equal(data.record, null)
  assert.equal(data.value, undefined)
})
test('unchanged owner and grant revisions are required, unrelated keys stay untouched and failed adds roll back', async () => {
  const { data, servers, env, service, connect, access } = example()
  const { revision } = await connect()
  servers.set('ivy', { name: 'composio', url: 'https://private.example.test', source: 'config' })
  await assert.rejects(
    service.run({ action: 'access', changes: { ivy: true }, all: false, revision }),
    /changed/,
  )
  servers.clear()
  env.set('ivy', 'another')
  await assert.rejects(access({ ivy: true }), /already/)
  assert.equal(env.get('ivy'), 'another')
  env.clear()
  data.failAdds.set(
    'ivy',
    new JsonRpcGatewayError("server 'composio' rejected: suspicious command/args configuration", {
      code: 4001,
    }),
  )
  await assert.rejects(access({ ivy: true }), /rejected: suspicious/)
  assert.equal(env.size, 0)
  data.failAdds.delete('ivy')
  await access({ ivy: true })
  env.set('ivy', 'replaced')
  await assert.rejects(access({ ivy: false }), /different project/)
  assert.equal(env.get('ivy'), 'replaced')
  assert.equal(servers.has('ivy'), true)
})
test('future Bots get no access until all Bots are explicitly included', async () => {
  const { data, service, connect, access, env } = example()
  await connect()
  data.all.push('camel')
  await service.reconcile()
  assert.equal(env.size, 0)
  await assert.rejects(access({ ivy: true }, true), /every current/)
  await access({ ivy: true, default: true, camel: true }, true)
  data.all.push('fox')
  await service.reconcile()
  assert.equal(env.get('fox'), secret)
  await access({ ivy: false }, false)
  data.all.push('owl')
  await service.reconcile()
  assert.equal(env.has('owl'), false)
})

test('malformed revisions and host-managed keys block Composio changes', async () => {
  const { data, state, connect, access, env, calls } = example()
  await connect()
  data.version = 2.5
  await assert.rejects(state, /changed/)
  data.version = 2
  data.managed = true
  await assert.rejects(access({ ivy: true }), /managed/)
  assert.equal(env.size, 0)
  assert.ok(!calls.includes('mcp.servers.add'))
})

test('bulk grants show each Bot’s plain reason, keep successes and distinguish failed from unconfirmed', async () => {
  const { data, env, servers, connect, state, access } = example()
  data.all.push('slow', 'fail', 'lag')
  await connect()
  data.slowAdds.set('slow', 120)
  data.failAdds.set(
    'fail',
    new JsonRpcGatewayError("server 'composio' rejected: suspicious command/args configuration", {
      code: 4001,
    }),
  )
  data.lagAdds.set('lag', 1)
  env.set('ivy', 'foreign-key-value')
  const error = await failure(access({ slow: true, fail: true, lag: true, ivy: true }))
  assert.match(error.message, /^Bot access failed or could not be confirmed\. /)
  assert.match(error.message, /@fail failed: server 'composio' rejected: suspicious command\/args configuration/)
  assert.match(error.message, /@ivy failed: This Bot already has a Composio key/)
  assert.doesNotMatch(error.message, /@slow|@lag/)
  assert.doesNotMatch(error.message, /EXAMPLE_ONLY|trs_one/)
  const view = await state()
  const grants = Object.fromEntries(view.grants.map((g) => [g.profile, g.state]))
  assert.equal(grants.slow, 'on')
  assert.equal(grants.lag, 'on')
  assert.equal(grants.fail, 'off')
  assert.equal(grants.ivy, 'off')
  assert.equal(env.get('slow'), secret)
  assert.equal(env.get('lag'), secret)
  assert.equal(env.has('fail'), false)
  assert.equal(env.get('ivy'), 'foreign-key-value')
  assert.equal(servers.has('slow'), true)
  assert.equal(servers.has('lag'), true)
  assert.deepEqual(data.addCalls, ['slow', 'fail', 'lag'])
})

test('a never-confirmed grant adds once, keeps the key and allows an own-key retry', async () => {
  const { data, env, servers, connect, access } = example()
  data.neverAdd.add('ivy')
  await connect()
  await assert.rejects(access({ ivy: true }), /did not confirm the new Bot access/)
  assert.deepEqual(data.addCalls, ['ivy'])
  assert.equal(env.get('ivy'), secret)
  assert.equal(servers.has('ivy'), false)
  assert.deepEqual(data.puts, ['ivy'])
  assert.equal(data.reveals.length, 0)
  data.neverAdd.delete('ivy')
  await access({ ivy: true })
  assert.deepEqual(data.reveals, ['ivy'])
  assert.equal(servers.has('ivy'), true)
  assert.deepEqual(data.puts, ['ivy'])
  assert.equal(data.addCalls.length, 2)
})

test('a failed rollback leaves this project’s key, says so and makes retry possible', async () => {
  const { data, env, servers, connect, access } = example()
  data.failAdds.set(
    'ivy',
    new JsonRpcGatewayError("server 'composio' rejected: suspicious command/args configuration", {
      code: 4001,
    }),
  )
  data.failErase.add('ivy')
  await connect()
  const failed = await failure(access({ ivy: true }))
  assert.match(failed.message, /rejected: suspicious command\/args configuration\. The Composio key remains in Vault & keys\./)
  assert.equal(env.get('ivy'), secret)
  assert.equal(servers.has('ivy'), false)
  assert.deepEqual(data.puts, ['ivy'])
  data.failAdds.delete('ivy')
  data.failErase.delete('ivy')
  await access({ ivy: true })
  assert.equal(servers.has('ivy'), true)
  assert.equal(env.get('ivy'), secret)
  assert.deepEqual(data.puts, ['ivy'])
  assert.equal(data.addCalls.length, 2)
})

test('partial success stays granted and retry only adds the failed Bot', async () => {
  const { data, env, servers, connect, state, access } = example()
  data.all.push('slow')
  await connect()
  data.slowAdds.set('slow', 80)
  data.failAdds.set(
    'ivy',
    new JsonRpcGatewayError("config must specify a 'url' (http) or 'command' (stdio), or a valid 'preset'", {
      code: 4063,
    }),
  )
  const error = await failure(access({ slow: true, ivy: true }))
  assert.match(error.message, /@ivy failed: config must specify a 'url'/)
  assert.doesNotMatch(error.message, /@slow/)
  assert.equal(env.get('slow'), secret)
  assert.equal(servers.has('slow'), true)
  assert.equal(env.has('ivy'), false)
  const before = await state()
  assert.equal(before.grants.find((g) => g.profile === 'slow')?.state, 'on')
  assert.equal(before.grants.find((g) => g.profile === 'ivy')?.state, 'off')
  data.failAdds.delete('ivy')
  await access({ ivy: true })
  assert.equal(servers.has('ivy'), true)
  assert.equal(env.get('ivy'), secret)
  assert.deepEqual(
    data.addCalls,
    ['slow', 'ivy', 'ivy'],
  )
})

test('grant errors redact keys, tokens and raw add payloads', async () => {
  const token = 'sk-proj-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c'
  const { data, connect, access } = example()
  await connect()
  data.addErrors.set('ivy', new Error(`mcp.servers.add refused api_key: ${secret} token: ${token}`))
  const failed = await failure(access({ ivy: true }))
  assert.match(failed.message, /mcp\.servers\.add refused/)
  assert.match(failed.message, /\[redacted\]/)
  assert.equal(failed.message.includes(secret), false)
  assert.equal(failed.message.includes(token), false)
  data.all.push('other')
  const bulk = await failure(access({ ivy: true, other: true }))
  assert.equal(bulk.message.includes(secret), false)
  assert.equal(bulk.message.includes(token), false)
  assert.match(bulk.message, /@ivy could not be confirmed: mcp\.servers\.add refused/)
  data.addErrors.set('ivy', new Error(`mcp.servers.add {"config":{"headers":{"x-api-key":"${token}"}}}`))
  const raw = await failure(access({ ivy: true }))
  assert.match(raw.message, /^Check the gateway connection and try again\. /)
  assert.equal(raw.message.includes(token), false)
  assert.equal(raw.message.includes('headers'), false)
})

test('known JSON-RPC refusals fail and roll back HQ’s own key; timeout, closed and unknown errors stay unconfirmed', async () => {
  for (const [code, message] of [
    [4001, "server 'composio' rejected: suspicious command/args configuration"],
    [4063, "config must specify a 'url' (http) or 'command' (stdio), or a valid 'preset'"],
    [4090, "server 'composio' already exists"],
  ] as const) {
    const { data, env, servers, connect, access } = example()
    await connect()
    data.failAdds.set('ivy', new JsonRpcGatewayError(message, { code }))
    const failed = await failure(access({ ivy: true }))
    assert.equal(failed.message.includes(message), true)
    assert.doesNotMatch(failed.message, /not confirm/)
    assert.equal(env.has('ivy'), false)
    assert.equal(servers.has('ivy'), false)
    assert.deepEqual(data.deletes, ['ivy'])
    assert.equal(data.addCalls.length, 1)
  }
  const unknown = [
    new Error('The request timed out.'),
    new Error('The connection closed.'),
    new JsonRpcGatewayError('internal error', { code: -32603 }),
  ]
  for (const error of unknown) {
    const { data, env, servers, connect, access } = example()
    await connect()
    data.addErrors.set('ivy', error)
    const failed = await failure(access({ ivy: true }))
    assert.match(failed.message, /The gateway did not confirm the new Bot access\./)
    assert.match(failed.message, /The Composio key remains in Vault & keys\./)
    assert.equal(env.get('ivy'), secret)
    assert.equal(servers.has('ivy'), false)
    assert.deepEqual(data.deletes, [])
    assert.equal(data.addCalls.length, 1)
  }
})

test('rollback keeps the key when another window turns the Bot on before deletion', async () => {
  const { data, env, servers, connect, state, access } = example()
  await connect()
  data.failAdds.set('ivy', new JsonRpcGatewayError("server 'composio' already exists", { code: 4090 }))
  data.onReveal = (profile) => {
    if (profile === 'ivy' && !servers.has('ivy'))
      servers.set('ivy', { name: 'composio', url, enabled: true, source: 'config' })
  }
  const failed = await failure(access({ ivy: true }))
  assert.match(failed.message, /already exists/)
  assert.match(failed.message, /The Composio key remains in Vault & keys\./)
  assert.equal(env.get('ivy'), secret)
  assert.equal(servers.has('ivy'), true)
  assert.deepEqual(data.deletes, [])
  assert.equal((await state()).grants.find((g) => g.profile === 'ivy')?.state, 'on')
})

test('a timed-out add keeps the key and a late add still leaves the Bot granted', async () => {
  const { data, env, servers, connect, state, access } = example()
  await connect()
  data.addErrors.set('ivy', new Error('The request timed out.'))
  const failed = await failure(access({ ivy: true }))
  assert.match(failed.message, /timed out/)
  assert.match(failed.message, /The gateway did not confirm the new Bot access\./)
  assert.match(failed.message, /The Composio key remains in Vault & keys\./)
  assert.equal(env.get('ivy'), secret)
  assert.equal(servers.has('ivy'), false)
  assert.deepEqual(data.deletes, [])
  assert.equal(data.addCalls.length, 1)
  servers.set('ivy', { name: 'composio', url, enabled: true, source: 'config' })
  assert.equal((await state()).grants.find((g) => g.profile === 'ivy')?.state, 'on')
  assert.equal(env.get('ivy'), secret)
})

test('8 and 20 fresh Bots grant without using any reveal', async () => {
  for (const count of [8, 20]) {
    const { data, env, servers, connect, access } = example()
    data.all = Array.from({ length: count }, (_, i) => (i === 0 ? 'default' : 'bot' + String(i + 1).padStart(2, '0')))
    await connect()
    const changes = Object.fromEntries(data.all.map((profile) => [profile, true]))
    await access(changes)
    assert.equal(servers.size, count)
    assert.equal(env.size, count)
    assert.equal(data.addCalls.length, count)
    assert.equal(data.revealAttempts.length, 0)
    assert.equal(data.reveals.length, 0)
  }
})

test('the reveal limit stops cleanly with un-attempted Bots and the next window finishes', async () => {
  for (const count of [8, 20]) {
    const { data, env, servers, connect, state, access } = example()
    data.all = Array.from({ length: count }, (_, i) => (i === 0 ? 'default' : 'bot' + String(i + 1).padStart(2, '0')))
    await connect()
    for (const profile of data.all) env.set(profile, secret)
    const error = await failure(
      access(Object.fromEntries(data.all.map((profile) => [profile, true]))),
    )
    assert.ok(error.message.length < 480)
    assert.match(error.message, /not attempted/)
    assert.match(error.message, /try again in 30 seconds/i)
    assert.doesNotMatch(error.message, /already has a Composio key/)
    assert.equal(data.reveals.length, 5)
    assert.equal(data.addCalls.length, 5)
    assert.equal(servers.size, 5)
    assert.equal(env.size, count)
    for (let round = 0; round < 5; round++) {
      const off = (await state()).grants.filter((g) => g.state === 'off').map((g) => g.profile)
      if (!off.length) break
      data.now += 30000
      const next = await access(Object.fromEntries(off.map((profile) => [profile, true]))).catch((e) => e as Error)
      if (next instanceof Error) {
        assert.ok(next.message.length < 480)
        assert.match(next.message, /not attempted/)
        assert.doesNotMatch(next.message, /already has a Composio key/)
      }
    }
    assert.equal(servers.size, count)
    assert.equal(env.size, count)
    assert.equal(data.addCalls.length, count)
    assert.equal(data.reveals.length, count)
  }
})

test('many failing Bots keep the message under 480 characters with +N more, next step and key preserved', async () => {
  const { data, env, servers, connect, access } = example()
  data.all = Array.from({ length: 8 }, (_, i) => (i === 0 ? 'default' : 'bot' + String(i + 1).padStart(2, '0')))
  await connect()
  for (const profile of data.all) env.set(profile, 'foreign-key-value')
  const error = await failure(
    access(Object.fromEntries(data.all.map((profile) => [profile, true]))),
  )
  assert.ok(error.message.length < 480)
  assert.match(error.message, /not attempted/)
  assert.match(error.message, /\(\+\d+ more\)/)
  assert.match(error.message, /try again in 30 seconds/i)
  assert.doesNotMatch(error.message, /429/)
  assert.equal(data.reveals.length, 5)
  assert.equal(data.addCalls.length, 0)
  assert.equal(servers.size, 0)
  for (const profile of data.all) assert.equal(env.get(profile), 'foreign-key-value')
})

test('slow confirmation reads finish and confirm a grant', async () => {
  for (const delay of [500, 900, 3000]) {
    const { data, env, servers, connect, access } = example()
    data.listDelays.set('ivy', delay)
    await connect()
    await access({ ivy: true })
    assert.equal(servers.has('ivy'), true)
    assert.equal(env.get('ivy'), secret)
    assert.equal(data.deletes.length, 0)
    assert.deepEqual(data.addCalls, ['ivy'])
  }
})

test('another window granting the Bot first reports success without rollback', async () => {
  const { data, env, servers, connect, access } = example()
  await connect()
  data.concurrent.add('ivy')
  data.failAdds.set('ivy', new JsonRpcGatewayError("server 'composio' already exists", { code: 4090 }))
  await access({ ivy: true })
  assert.equal(servers.has('ivy'), true)
  assert.equal(env.get('ivy'), secret)
  assert.deepEqual(data.deletes, [])
})

test('a grant landing between the key PUT and the re-check counts as success', async () => {
  const { data, env, servers, connect, access } = example()
  await connect()
  data.landOnPut.add('ivy')
  await access({ ivy: true })
  assert.equal(servers.has('ivy'), true)
  assert.equal(env.get('ivy'), secret)
  assert.deepEqual(data.addCalls, [])
  assert.deepEqual(data.deletes, [])
})

test('replacing a stored key redacts both keys from setup errors', async () => {
  const { api, connect, state, service } = example()
  await connect()
  const next = secret + '_NEW'
  api.verify = async () => {
    throw Error(`verify failed ${secret} ${next}`)
  }
  const failed = await failure(service.run({ action: 'setup', label: 'Example', key: next, revision: (await state()).revision }))
  assert.equal(failed.message.includes(secret), false)
  assert.equal(failed.message.includes(next), false)
  assert.equal(failed.message.includes('_NEW'), false)
  assert.match(failed.message, /\[redacted\]/)
})

test('many long Bot names shorten the list and keep the next step in every language', async () => {
  const { data, env, connect, access } = example()
  data.all = Array.from({ length: 30 }, (_, i) => i === 0 ? 'default' : 'bot-' + 'long-name-'.repeat(3) + String(i).padStart(2, '0'))
  await connect()
  for (const profile of data.all) env.set(profile, 'foreign-key-value')
  const error = await failure(access(Object.fromEntries(data.all.map((profile) => [profile, true]))))
  assert.ok(error.message.length < 480)
  assert.match(error.message, /@bot-long-name-/)
  assert.match(error.message, /not attempted \(\+\d+ more\)/)
  assert.match(error.message, /\. Try again in 30 seconds to finish\.$/)
  assert.doesNotMatch(error.message, /\.; |\. \.|not attempted \./)
  for (const locale of ['en', 'zh-Hans', 'zh-Hant'] as const) {
    const text = errorWords(error.message, locale, 'darwin')
    assert.ok(text.length < 480, locale)
    assert.match(text, /@bot-long-name-/, locale)
    assert.match(text, /\+\d+ more/, locale)
    assert.match(text, /Try again in 30 seconds|30 秒/, locale)
    if (locale !== 'en') assert.doesNotMatch(text, /not attempted|failed|could not be confirmed/, locale)
  }
})

test('a different key written just after the PUT is not reported as success', async () => {
  const { data, env, servers, connect, access } = example()
  await connect()
  data.wrongPut.set('ivy', 'foreign-key-after-put')
  await assert.rejects(access({ ivy: true }), /different project key/)
  assert.equal(env.get('ivy'), 'foreign-key-after-put')
  assert.equal(servers.has('ivy'), false)
  assert.deepEqual(data.deletes, [])
  assert.deepEqual(data.addCalls, [])
  assert.equal(data.revealAttempts.length, 0)
})

test('errors reach the renderer as plain Error with no raw cause or key', async () => {
  const token = 'sk-proj-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c'
  const { data, connect, access } = example()
  await connect()
  data.all.push('other')
  data.addErrors.set(
    'ivy',
    new JsonRpcGatewayError(`mcp.servers.add refused ${secret} token ${token}`, { code: 4001 }),
  )
  const attempts: Record<string, boolean>[] = [{ ivy: true }, { ivy: true, other: true }]
  for (const changes of attempts) {
    const failed = await failure(access(changes))
    assert.equal(failed.name, 'Error')
    assert.equal(failed.constructor, Error)
    assert.equal(failed.cause, undefined)
    assert.doesNotMatch(errorText(`Error invoking remote method 'hq:call': ${String(failed)}`), /Grant(?:Failure|Error):/)
    const exposed = JSON.stringify({ message: failed.message, stack: failed.stack, cause: failed.cause, own: { ...failed } })
    assert.equal(exposed.includes(secret), false)
    assert.equal(exposed.includes(token), false)
    assert.match(failed.message, /\[redacted\]/)
  }
})

test('bulk failures keep a reason, key remains and the next step when the list is cut', async () => {
  const { data, env, connect, access } = example()
  data.all.push('bot2', 'bot3')
  await connect()
  for (const profile of ['ivy', 'bot2', 'bot3']) {
    data.failAdds.set(
      profile,
      new JsonRpcGatewayError("server 'composio' rejected: suspicious command/args configuration", {
        code: 4001,
      }),
    )
    data.failErase.add(profile)
  }
  const error = await failure(access({ ivy: true, bot2: true, bot3: true }))
  assert.ok(error.message.length < 480)
  assert.match(error.message, /rejected: suspicious command\/args configuration/)
  assert.match(error.message, /The Composio key remains in Vault & keys\./)
  assert.match(error.message, /\(\+1 more\)/)
  assert.match(error.message, /Try again\./)
  for (const profile of ['ivy', 'bot2', 'bot3']) assert.equal(env.get(profile), secret)
})

import { aliasName } from '../electron/composioApi'
test('mobile-compatible aliases and explicit, account-bound identity lookup', async () => {
  assert.equal(aliasName(' Work__ Drive?! '), 'work-drive')
  assert.equal(aliasName('a'.repeat(31) + '-bb'), 'a'.repeat(31))
  assert.throws(() => aliasName('!!!'))
  const api = new ComposioApi(async (url, init) => {
    assert.equal(String(url), 'https://backend.composio.dev/api/v3/tools/execute/GMAIL_GET_PROFILE')
    assert.deepEqual(JSON.parse(String(init?.body)), { arguments: { user_id: 'me' }, user_id: p.userId, connected_account_id: 'ca1' })
    return Response.json({ successful: true, data: { response_data: { emailAddress: 'demo@example.test' } } })
  })
  await assert.rejects(api.identity(p, 'untrusted', 'ca1'))
  assert.equal(await api.identity(p, 'gmail', 'ca1'), 'demo@example.test')
})

test('Composio retries without a return URL only for an explicit unsupported callback response', async () => {
  const callback = 'http://127.0.0.1:12345/composio/example'
  for (const status of [422, 403]) {
    const bodies: Record<string, string>[] = []
    const api = new ComposioApi(async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      if (bodies.length === 1) return Response.json({ error: 'unsupported callback_url' }, { status })
      return Response.json({ redirect_url: 'https://connect.composio.dev/start', connected_account_id: 'test' })
    })
    const flow = api.link(p, 'gmail', 'Work_Drive', callback)
    if (status === 403) await assert.rejects(flow, /permissions/)
    else assert.equal((await flow).page.host, 'connect.composio.dev')
    assert.equal(bodies.length, status === 403 ? 1 : 2)
    assert.deepEqual(bodies[0], { toolkit: 'gmail', alias: 'work-drive', callback_url: callback })
    if (status === 422) assert.deepEqual(bodies[1], { toolkit: 'gmail', alias: 'work-drive' })
  }
})

test('an active project auth configuration clears the custom setup warning only for the matching toolkit', async () => {
  const api = new ComposioApi(async address => {
    const path = new URL(String(address)).pathname
    if (path === '/api/v3.1/tool_router/session/trs_one/toolkits') return Response.json({ items: [
      { slug: 'drive', auth_schemes: ['OAUTH2'], composio_managed_auth_schemes: [] },
    ] })
    if (path === '/api/v3/auth_configs') return Response.json({ items: [
      { status: 'ACTIVE', toolkit: { slug: 'drive' } },
    ] })
    return Response.json({ items: [] })
  })
  assert.equal((await api.detail(p, 'drive')).app.custom, false)
})

test('unlink is blocked while future Bot access is enabled even when no server is present', async () => {
  const { connect, state, data, service } = example()
  await connect()
  data.record = { ...data.record as Project, allBots: true }
  await assert.rejects(service.run({ action: 'unlink', revision: (await state()).revision }), /All Bots/)
  assert.ok(data.value)
  assert.ok(data.record)
})

test('a replaced project key reaches the Bots that used the old one and leaves other keys alone', async () => {
  const { connect, access, state, service, env, data } = example()
  await connect()
  await access({ ivy: true, default: true })
  const next = secret + '_NEW'
  const replace = async () =>
    service.run({ action: 'setup', label: 'Example', key: next, revision: (await state()).revision })
  env.set('default', 'another')
  await assert.rejects(replace(), /@default/)
  assert.equal(data.value?.key, next)
  assert.equal(env.get('ivy'), next)
  assert.equal(env.get('default'), 'another')
})
