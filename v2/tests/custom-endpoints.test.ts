import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { GatewayHttp, HttpRequest } from '../electron/gatewayHttp'
import { endpoints, changeEndpoint, editEndpoint } from '../electron/customEndpoints'
import { allowsRead } from '../src/shared/readOnly'

const profile = 'default'
const root = '/api/providers/custom-endpoints'
const original = {
  id: 'Studio.2:8080',
  name: 'Studio',
  model: 'writer',
  base_url: 'https://studio.example/v1/',
  source: 'providers',
  has_api_key: true,
  can_clear_current_key: true,
  api_key_preview: 'fixture-preview',
  is_current: false,
}

function gateway() {
  const data = {
    current: { provider: 'demo', model: 'reader' },
    endpoints: [{ ...original }],
  }
  const calls: HttpRequest[] = []
  const api: GatewayHttp = async (q) => {
    calls.push(q)
    assert.equal(q.profile, profile)
    assert.equal(q.includeDefaultProfile, true)
    if (!q.method) return data
    if (q.method === 'DELETE') data.endpoints = []
    else if (q.path.endsWith('/activate')) {
      data.current = { provider: original.id, model: original.model }
      data.endpoints[0].is_current = true
    } else if ((q.body as { api_key?: string }).api_key === '') data.endpoints[0].has_api_key = false
    return { ok: true }
  }
  const read = async () => (await endpoints(api, { profile }))[0]
  return { api, data, calls, read }
}

test('activation, key removal and deletion use the exact provider ID and explicit profile', async () => {
  const { api, calls, read } = gateway()
  const before = await read()
  assert.doesNotMatch(JSON.stringify(before), /fixture-preview/)
  await changeEndpoint(api, { profile, before, action: 'activate' })
  const active = await read()
  assert(active.isDefault)
  await assert.rejects(changeEndpoint(api, { profile, before: active, action: 'activate' }), /changed/)
  await editEndpoint(api, { profile, before: active, endpoint: active, removeKey: true, test: false })
  const cleared = await read()
  assert(!cleared.keySet)
  await changeEndpoint(api, { profile, before: cleared, action: 'delete' })
  assert.equal(await read(), undefined)
  const writes = calls.filter((q) => q.method)
  assert.deepEqual(
    writes.map((q) => [q.method, q.path]),
    [
      ['POST', root + '/Studio.2%3A8080/activate'],
      ['POST', root],
      ['DELETE', root + '/Studio.2%3A8080'],
    ],
  )
  assert.equal((writes[1].body as { api_key: string }).api_key, '')
  assert.equal((writes[1].body as { clear_current_key: boolean }).clear_current_key, true)
  assert(!allowsRead('changeEndpoint', { profile, before, action: 'delete' }))
})

test('a gateway that retains the active key must switch defaults before removal', async () => {
  const { api, calls, data, read } = gateway()
  data.endpoints[0].can_clear_current_key = false
  data.endpoints[0].is_current = true
  const active = await read()
  assert(!active.canClearKey)
  const clear = (before: typeof active) =>
    editEndpoint(api, { profile, before, endpoint: before, removeKey: true, test: false })
  await assert.rejects(clear(active), /another default/)
  await assert.rejects(clear({ ...active, canClearKey: true }), /changed/)
  assert(!calls.some((q) => q.method))
  data.endpoints[0].is_current = false
  await clear(await read())
  const write = calls.find((q) => q.method)
  assert.equal((write?.body as { clear_current_key: boolean }).clear_current_key, false)
  assert(!(await read()).keySet)
})

test('changed defaults, credentials, identities and stale provider revisions invalidate review', async () => {
  const { api, calls, data, read } = gateway()
  const before = await read()
  const change = () => changeEndpoint(api, { profile, before, action: 'delete' })
  data.current.model = 'newer'
  await assert.rejects(change(), /changed/)
  data.current.model = 'reader'
  data.endpoints[0].api_key_preview = 'rotated'
  await assert.rejects(change(), /changed/)
  data.endpoints[0].api_key_preview = original.api_key_preview
  await assert.rejects(
    changeEndpoint(api, { profile, before, action: 'delete' }, () => 'another account'),
    /changed/,
  )
  data.endpoints.push({ ...original, id: original.id.toLowerCase() })
  await assert.rejects(change(), /ambiguous/)
  assert(!calls.some((q) => q.method))
})

test('disconnected owners and parallel windows cannot confirm a second change', async () => {
  const { api, calls } = gateway()
  let owner: string | undefined = 'original'
  const identity = () => owner
  const [before] = await endpoints(api, { profile }, identity)
  const decide = () => changeEndpoint(api, { profile, before, action: 'activate' }, identity)
  const first = decide()
  const second = decide()
  owner = undefined
  await Promise.all([assert.rejects(first, /changed/), assert.rejects(second, /Wait/)])
  assert(!calls.some((q) => q.method))
  owner = 'original'
  await decide()
  assert.equal(calls.filter((q) => q.method).length, 1)
})

test('unconfirmed writes and mismatched default models never produce success', async () => {
  const { api, read, data } = gateway()
  const before = await read()
  const stale: GatewayHttp = async (q) => (q.method ? { ok: true } : api(q))
  await assert.rejects(changeEndpoint(stale, { profile, before, action: 'delete' }), /verify/)
  await assert.rejects(
    editEndpoint(stale, { profile, before, endpoint: before, removeKey: true, test: false }),
    /verify/,
  )
  const wrong: GatewayHttp = async (q) => {
    const result = await api(q)
    if (q.method) data.current.model = 'something else'
    return result
  }
  await assert.rejects(changeEndpoint(wrong, { profile, before, action: 'activate' }), /verify/)
})

test('unsafe, direct and unsupported providers cannot be mutated', async () => {
  const { api, data, calls, read } = gateway()
  const before = await read()
  for (const fields of [
    { key: 'replace', test: false },
    { key: '', test: true },
  ])
    await assert.rejects(
      editEndpoint(api, { profile, before, endpoint: before, removeKey: true, ...fields }),
      /Check/,
    )
  for (const source of ['direct-config', 'unknown']) {
    data.endpoints[0].source = source
    await assert.rejects(
      changeEndpoint(api, { profile, before: await read(), action: 'delete' }),
      /saved provider/,
    )
  }
  data.endpoints[0].source = 'providers'
  for (const url of [
    'https://user:fixture-key@one.example',
    'http://one.example',
    'https://one.example/?key=fixture-key',
  ]) {
    data.endpoints[0].base_url = url
    const hidden = await read()
    assert.equal(hidden.url, '')
    await assert.rejects(
      changeEndpoint(api, { profile, before: hidden, action: 'activate' }),
      /saved provider/,
    )
  }
  assert(!calls.some((q) => q.method))
})

test('endpoint discovery keeps only selected alias routing, clears context explicitly and forbids origin changes', async () => {
  let resolved = 'https://studio.example/v1'
  const row = { ...original, context_length: 65536 as number | null }
  const detail = { id: 'writer', canonical_model: 'plain', reasoning_effort: 'high' }
  const api: GatewayHttp = async q => {
    if (!q.method) return { endpoints: [row] }
    if (q.path.endsWith('/validate')) return { ok: true, models: ['writer', 'plain'],
      resolved_base_url: resolved, model_details: [{ ...detail, api_key: 'private' }, { id: 'plain' }] }
    const body = q.body as Record<string, unknown>
    assert.deepEqual(body.model_details, [detail])
    assert.equal(body.context_length, null)
    assert.equal(body.models, undefined)
    row.context_length = null
    return { ok: true }
  }
  const [before] = await endpoints(api, { profile })
  const test = () => editEndpoint(api, { profile, endpoint: { ...before, id: '', url: 'https://studio.example' }, test: true })
  const discovery = await test()
  assert.equal(discovery?.url, resolved)
  assert.deepEqual(discovery?.details, [detail])
  await editEndpoint(api, { profile, before, endpoint: { ...before, context: undefined }, routing: detail, test: false })
  resolved = 'https://other.example/v1'
  await assert.rejects(test(), /another address/)
  row.base_url = 'http://studio.lan:8080/v1'
  const [legacy] = await endpoints(api, { profile })
  assert.equal(legacy.legacyAddress, row.base_url)
  assert.equal(legacy.url, '')
  await assert.rejects(editEndpoint(api, { profile, endpoint: { ...before, url: row.base_url }, test: true }), /HTTPS/)
})
