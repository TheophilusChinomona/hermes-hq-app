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
  row.base_url = 'http://studio.example/v1'
  const [legacy] = await endpoints(api, { profile })
  assert.equal(legacy.legacyAddress, row.base_url)
  assert.equal(legacy.url, '')
  await assert.rejects(editEndpoint(api, { profile, endpoint: { ...before, url: row.base_url }, test: true }), /HTTPS/)
})

test('plain http reaches only a private network, and only after the warning', async () => {
  const { api, data, calls, read } = gateway()
  data.endpoints = []
  const draft = { id: '', name: 'Workshop', url: 'http://workshop.lan:8080/v1', model: 'writer', mode: '', discover: true }
  const save = (url: string, cleartext?: boolean, test = false) =>
    editEndpoint(api, { profile, endpoint: { ...draft, url }, key: 'fixture-key', cleartext, test })
  for (const url of ['http://studio.example/v1', 'http://203.0.113.9/v1', 'http://studio.example./v1', 'ftp://workshop.lan'])
    await assert.rejects(save(url, true), /HTTPS|full endpoint/)
  for (const url of [draft.url, 'http://192.168.1.20:1234/v1', 'http://homeserver:8080/v1'])
    for (const test of [true, false]) await assert.rejects(save(url, undefined, test), /unencrypted/)
  assert(!calls.some((q) => q.method))
  const accept: GatewayHttp = async (q) => {
    if (q.method === 'POST') {
      const body = q.body as { name: string; base_url: string; model: string }
      data.endpoints = [{ ...original, id: 'workshop', name: body.name, base_url: body.base_url, model: body.model }]
    }
    return api(q)
  }
  await editEndpoint(accept, { profile, endpoint: draft, key: 'fixture-key', cleartext: true, test: false })
  const saved = await read()
  assert.equal(saved.url, draft.url)
  assert.equal(saved.legacyAddress, undefined)
  // A saved address was accepted before, so another edit doesn't ask again.
  await editEndpoint(accept, { profile, before: saved, endpoint: { ...saved, model: 'reader' }, test: false })
  assert.equal((await read()).model, 'reader')
})

test('a saved key never follows its provider to another address', async () => {
  const { api, data, calls, read } = gateway()
  const move: GatewayHttp = async (q) => {
    if (q.path.endsWith('/validate')) {
      calls.push(q)
      return { ok: true, models: ['writer'] }
    }
    if (q.method === 'POST') Object.assign(data.endpoints[0], { base_url: (q.body as { base_url: string }).base_url })
    return api(q)
  }
  const before = await read()
  const endpoint = { ...before, url: 'https://new.example/v1' }
  for (const key of [undefined, '', '  '])
    await assert.rejects(editEndpoint(move, { profile, before, endpoint, key, test: false }), /key again|valid credential/)
  assert(!calls.some((q) => q.method))
  // Checking the new address is not tied to the saved entry, which would let the gateway use its key.
  await editEndpoint(move, { profile, before, endpoint, test: true })
  const check = calls.find((q) => q.path.endsWith('/validate'))!.body as { id: string; api_key?: string }
  assert.equal(check.id, '')
  assert.equal(check.api_key, undefined)
  await editEndpoint(move, { profile, before, endpoint, key: 'fresh-fixture-key', test: false })
  const write = calls.findLast((q) => q.method === 'POST')!.body as { id: string; base_url: string; api_key: string }
  assert.deepEqual([write.id, write.base_url, write.api_key], [original.id, endpoint.url, 'fresh-fixture-key'])
  const moved = await read()
  await editEndpoint(move, { profile, before: moved, endpoint: { ...moved, url: 'https://third.example/v1' }, removeKey: true, test: false })
  assert(!(await read()).keySet)
})

test('a public http provider saved elsewhere can be moved to https or removed, never used', async () => {
  const { api, data, read, calls } = gateway()
  data.endpoints[0].base_url = 'http://studio.example/v1'
  const before = await read()
  assert.deepEqual([before.url, before.legacyAddress], ['', 'http://studio.example/v1'])
  await assert.rejects(changeEndpoint(api, { profile, before, action: 'activate' }), /saved provider/)
  const move: GatewayHttp = async (q) => {
    if (q.method === 'POST') data.endpoints[0].base_url = (q.body as { base_url: string }).base_url
    return api(q)
  }
  const endpoint = { ...before, url: 'https://studio.example/v1' }
  await assert.rejects(editEndpoint(move, { profile, before, endpoint, test: false }), /key again/)
  await assert.rejects(editEndpoint(move, { profile, before, endpoint: { ...before, url: before.legacyAddress! }, key: 'fixture', cleartext: true, test: false }), /HTTPS/)
  assert(!calls.some((q) => q.method))
  await editEndpoint(move, { profile, before, endpoint, key: 'fixture-key', test: false })
  assert.equal((await read()).url, endpoint.url)
  data.endpoints[0].base_url = 'http://studio.example/v1'
  await changeEndpoint(api, { profile, before: await read(), action: 'delete' })
  assert.equal(await read(), undefined)
})
