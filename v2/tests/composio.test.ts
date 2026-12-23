import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Composio } from '../electron/composio'
import { ComposioApi, sessionId, serviceLink, type Project } from '../electron/composioApi'
import { ComposioGateway } from '../electron/composioGateway'
import { allowsRead } from '../src/shared/readOnly'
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

function example(catalog?: (query: URLSearchParams) => Response) {
  const data = {
    value: undefined as Project | undefined,
    record: null as unknown,
    version: 0,
    managed: false,
    failed: false,
    all: ['default', 'ivy'],
    approve: 0,
  }
  const env = new Map<string, string>(),
    servers = new Map<string, Record<string, unknown>>(),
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
      if (method === 'mcp.servers.list')
        return { servers: servers.has(profile) ? [servers.get(profile)] : [] }
      if (method === 'mcp.servers.add') {
        assert.deepEqual(q.config, { url, headers: { 'x-api-key': '${COMPOSIO_API_KEY}' } })
        if (data.failed) return { ok: false }
        servers.set(profile, { name: 'composio', url, enabled: true, source: 'config' })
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
        env.set(q.profile, (q.body as { value: string }).value)
        return { ok: true }
      }
      if (q.method === 'DELETE') {
        env.delete(q.profile)
        return { ok: true }
      }
      if (q.path === '/api/env/reveal') return { value: env.get(q.profile) }
      return { COMPOSIO_API_KEY: { is_set: env.has(q.profile), channel_managed: data.managed } }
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
  return { calls, servers, env, connect, state, access, data, service }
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
  data.failed = true
  await assert.rejects(access({ ivy: true }), /not confirmed/)
  assert.equal(env.size, 0)
  data.failed = false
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
