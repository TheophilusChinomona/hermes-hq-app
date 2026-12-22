import assert from 'node:assert/strict'
import test from 'node:test'
import { gbrainService } from '../electron/gbrain'
import type { GatewayHttp, HttpRequest } from '../electron/gatewayHttp'
import { brainPlugin, type GBrainQuery } from '../src/shared/gbrain'
import { allowsRead } from '../src/shared/readOnly'

const profile = 'jasper'
const api = '/api/plugins/' + brainPlugin
const available = {
  installed: true,
  ready: true,
  stats: { total_pages: 0 },
  supports_ask: true,
  supports_private_facts: true,
  settings: { enabled: true, allow_writes: false },
}
const configured = async () => ({ plugins: [{ name: brainPlugin, enabled: true }] })
const run = (http: GatewayHttp, locked = () => false) =>
  gbrainService(http, (p) => (p === profile ? 'studio' : undefined), configured, locked)
const save = { profile, action: 'save', fact: '  Review on Tuesday.  ', visibility: 'private' } as const

test('GBrain readiness distinguishes empty, uninitialized, disabled and unavailable profiles', async () => {
  const state = await run(async () => available)({ profile, action: 'status' })
  assert.ok(state.ready && state.enabled && state.canSave && state.supportsAsk)
  assert.equal(state.count, 0)
  const offline = await run(async () => ({ ...available, ready: false }))({ profile, action: 'status' })
  assert.match(offline.error!, /database/)
  assert.ok(!offline.canSave)
  const disabled = gbrainService(
    async () => ({ installed: false, ready: false }),
    () => profile,
    async () => ({ plugins: [] }),
    () => false,
  )
  assert.match((await disabled({ profile, action: 'status' })).error!, /Install/)
  assert.equal((await disabled({ profile, action: 'status' })).installed, false)
  await assert.rejects(disabled(save))
  await assert.rejects(run(async () => assert.fail())({ ...save, profile: 'all' }))
  await assert.rejects(run(async () => assert.fail())({ ...save, profile: 'unknown' }))
})

test('GBrain Ask requests the Bot endpoint and never falls back to private results', async () => {
  const calls: HttpRequest[] = []
  const read = run(async (q) => {
    calls.push(q)
    return {
      ok: true,
      results: [
        { slug: 'launch', title: 'Atlas' },
        { slug: 'desk', visibility: 'private' },
        { slug: 'profile', readable_by: ['private'] },
        { slug: 'bad', result_type: 'fact' },
      ],
      facts: [
        { fact: 'schedule', visibility: 'world' },
        { fact: 'private', visibility: 'private' },
        { fact: 'unknown' },
      ],
    }
  })
  const hits = await read({ profile, action: 'ask', q: 'Atlas' })
  assert.deepEqual(
    hits.results.map((p) => p.slug),
    ['launch'],
  )
  assert.deepEqual(
    hits.facts.map((f) => f.text),
    ['schedule'],
  )
  assert.equal(calls[0].path, api + '/ask')
  assert.equal(calls[0].query?.mode, 'keyword')
  assert.equal(calls[0].profile, profile)
  assert.equal(calls[0].includeDefaultProfile, true)
  assert.equal((await read({ profile, action: 'facts', q: '' })).facts.length, 3)
  await assert.rejects(
    run(async () => ({ ok: false, error: 'host secret' }))({ profile, action: 'ask', q: 'foo' }),
    /could not complete/,
  )
})

test('GBrain scopes page paths and reads content before connected pages', async () => {
  const calls: HttpRequest[] = []
  const read = run(async (q) => {
    calls.push(q)
    return {
      ok: true,
      slug: 'launch/été',
      source_id: 'studio',
      compiled_truth: 'Hello',
      brief: q.query?.brief === 'true',
      neighbors: [{ slug: 'print', source_id: 'studio' }],
      backlinks: [{ slug: 'print', source_id: 'studio' }],
    }
  })
  const page = { profile, action: 'page', slug: 'launch/été', sourceId: 'studio', brief: true } as const
  for (const slug of ['../keys', '/settings', 'a%2fb', 'a?profile=b', 'a#x', 'a//b'])
    await assert.rejects(read({ ...page, slug }))
  await assert.rejects(read({ ...page, sourceId: 'a&profile=x' }))
  assert.equal(calls.length, 0)
  const initial = await read(page)
  assert.equal(initial.page?.text, 'Hello')
  assert.equal(initial.brief, true)
  assert.equal(calls[0].path, api + '/pages/launch/%C3%A9t%C3%A9')
  assert.deepEqual(calls[0].query, { source_id: 'studio', brief: 'true' })
  assert.equal((await read({ ...page, brief: false })).links?.length, 1)
  assert.ok((calls[1].timeout ?? 0) > 30000)
  await assert.rejects(read({ ...page, sourceId: 'wrong' }), /verify/)
})

test('GBrain enforces explicit visibility, host support and the current connection when writing', async () => {
  for (const action of ['save', 'correct', 'recall', 'other'])
    assert.equal(allowsRead('gbrain', { action }), false)
  for (const action of ['status', 'pages', 'facts', 'page', 'ask'])
    assert.equal(allowsRead('gbrain', { action }), true)
  const calls: HttpRequest[] = []
  const execute = run(async (q) => {
    calls.push(q)
    return q.method ? { ok: true } : available
  })
  await execute(save)
  assert.deepEqual(calls.at(-1)?.body, {
    fact: 'Review on Tuesday.',
    provenance: 'Hermes HQ',
    visibility: 'private',
  })
  await assert.rejects(execute({ ...save, visibility: undefined } as unknown as GBrainQuery))
  await assert.rejects(execute({ ...save, fact: 'X'.repeat(2001) }))
  assert.equal(calls.filter((q) => q.method).length, 1)
  await assert.rejects(run(async () => ({ ...available, supports_private_facts: false }))(save))
  await assert.rejects(run(async () => ({ ...available, ok: undefined }))(save), /confirm/)
  let locked = false
  await assert.rejects(
    run(
      async () => {
        locked = true
        return available
      },
      () => locked,
    )(save),
  )
  let owner = 'first'
  await assert.rejects(
    gbrainService(
      async () => {
        owner = 'second'
        return available
      },
      () => owner,
      configured,
      () => false,
    )(save),
    /changed/,
  )
})

test('GBrain corrections keep the reviewed source and sharing rules, and recall only changes on confirmation', async () => {
  const calls: HttpRequest[] = []
  const submit = run(async (q) => {
    calls.push(q)
    return q.method
      ? { ok: true, settings: { auto_recall: true } }
      : { ...available, supports_fact_corrections: true }
  })
  const change = {
    profile,
    action: 'correct',
    fact: 'New',
    original: { title: 'Launch', visibility: 'private', text: 'Old', id: '42', slug: '', sourceId: 'studio' },
  } as const
  await submit(change)
  assert.equal(calls.at(-1)?.path, api + '/facts/42')
  assert.deepEqual(calls.at(-1)?.body, {
    fact: 'New',
    source_id: 'studio',
    visibility: 'private',
    entity: 'Launch',
    kind: 'fact',
  })
  await assert.rejects(submit({ ...change, original: { ...change.original, id: '../settings' } }))
  assert.equal((await submit({ profile, action: 'recall', enabled: true })).autoRecall, true)
  assert.deepEqual(calls.at(-1)?.body, { auto_recall: true })
  await assert.rejects(submit({ profile, action: 'recall', enabled: false }), /confirm/)
})

import { GatewayHttpError } from '../electron/gatewayHttp'
test('brief fallback preserves source and content, and never retries a permission failure', async () => {
  for (const status of [400, 422, 403]) {
    let calls = 0
    const read = run(async request => {
      calls++
      assert.equal(request.query?.source_id, 'studio')
      if (request.query?.brief) throw new GatewayHttpError(status)
      return { ok: true, slug: 'art', compiled_truth: 'Summary', content: 'Full text',
        neighbors: [{ slug: 'inks' }], backlinks: [{ slug: 'inks' }] }
    })
    const page = read({ profile, action: 'page', slug: 'art', sourceId: 'studio', brief: true })
    if (status === 403) await assert.rejects(page)
    else {
      const result = await page
      assert.equal(result.page?.text, 'Summary\n\nFull text')
      assert.equal(result.links?.[0].slug, 'inks')
      assert.equal(result.backlinks?.[0].slug, 'inks')
    }
    assert.equal(calls, status === 403 ? 1 : 2)
  }
})
