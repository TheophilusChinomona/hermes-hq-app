import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { modelSettings } from '../electron/modelSetup'
import {
  backupPatch,
  delegation,
  delegationPatch,
  endpoint,
  fallbackSettings,
  mixtures,
  mixturePatch,
  routes,
  routesPatch,
  type Row,
} from '../electron/modelRecords'
import {
  copyPreset,
  mixtureIssue,
  moveItem,
  removePreset,
  type ModelEdit,
  type SetupArea,
} from '../src/shared/modelSetup'
import { agentResults } from '../src/shared/agent'
import { canOpenAgent } from '../src/shared/availability'
import type { HostInfo } from '../src/shared/types'
import { record } from '../src/shared/identity'

const profile = 'jasper'
const owner = () => '/fictional/Jasper'
const get = (area: SetupArea) => ({ profile, action: 'load' as const, area })
const write = (edit: ModelEdit, expected: string) => ({ profile, action: 'save' as const, expected, edit })
const catalog = () => ({
  tasks: [{ task: 'vision', model: 'studio', provider: 'fixture', api_key: 'private-preview' }],
  main: { provider: 'fixture', model: 'draft' },
})
const draft: ModelEdit = {
  area: 'helpers',
  task: 'vision',
  choice: { provider: 'fixture', model: 'review' },
  endpoint: '',
  effort: 'medium',
}

test('helper assignment binds a single cost confirmation to the reviewed profile and payload', async () => {
  const data = catalog()
  let posts = 0
  const http: GatewayHttp = async (q) => {
    assert.equal(q.profile, profile)
    if (q.path === '/api/model/auxiliary') return data
    assert.equal(q.path, '/api/model/set')
    assert.equal(q.method, 'POST')
    const p = record(q.body)
    assert.equal(p.task, 'vision')
    assert.equal(p.scope, 'auxiliary')
    posts++
    if (!p.confirm_expensive_model)
      return { ok: false, confirm_required: true, confirm_message: 'This model costs more.' }
    Object.assign(data.tasks[0], p)
    return { ok: true }
  }
  const run = modelSettings(http, owner)
  const start = await run(get('helpers'))
  assert.doesNotMatch(JSON.stringify(start), /private-preview|api_key/)
  const request = await run(write(draft, start.revision))
  assert.match(request.warning!, /costs more/)
  assert.equal(data.tasks[0].model, 'studio')
  await assert.rejects(
    run(write({ ...draft, confirmation: request.confirmation, effort: '' }, start.revision)),
    /cost warning/,
  )
  await assert.rejects(
    run(write({ ...draft, confirmation: request.confirmation }, start.revision)),
    /cost warning/,
  )
  const confirmation = (await run(write(draft, start.revision))).confirmation
  const changed = await run(write({ ...draft, confirmation }, start.revision))
  assert.equal(data.tasks[0].model, 'review')
  assert.notEqual(changed.revision, start.revision)
  await assert.rejects(run(write(draft, start.revision)), /changed/)
  await assert.rejects(run(write({ ...draft, task: '' }, changed.revision)), /changed/)
  assert.equal(posts, 3)
})
test('a stale, interrupted or unverified model write never reports success', async () => {
  let key = 'before'
  const data = catalog()
  const run = modelSettings(
    async (q) => {
      if (q.method === 'GET') return data
      return { ok: true }
    },
    () => key,
  )
  const { revision } = await run(get('helpers'))
  await assert.rejects(run(write(draft, revision)), /did not confirm/)
  key = 'after'
  await assert.rejects(run(write(draft, revision)), /changed/)
  const drift = modelSettings(
    async () => {
      key = 'other'
      return data
    },
    () => key,
  )
  await assert.rejects(drift(get('helpers')), /changed/)
  await assert.rejects(run({ ...get('helpers'), profile: 'all' }), /connected Bot/)
  for (const bad of [
    'https://u:p@example.invalid',
    'https://example.invalid?access=y',
    'file:///tmp/model',
    'bad',
  ]) {
    assert.throws(() => endpoint(bad))
  }
})

test('mixtures copy deeply, reject recursion, preserve optional values and retain one default', () => {
  const m = mixtures({
    presets: {
      daily: {
        reference_models: [
          { provider: 'fixture', model: 'draft', enabled: false },
          { provider: 'fixture', model: 'review' },
        ],
        aggregator: { provider: 'fixture', model: 'studio' },
        reference_timeout: 14,
        reference_temperature: 0,
        fanout: 'every_n:2',
        degraded_reference_policy: 'silent',
      },
    },
    default_preset: 'daily',
    active_preset: 'daily',
  })
  const clone = copyPreset(m, 'Extra Notes', m.presets[0])
  const second = clone.presets[1]
  assert.equal(second.name, 'extra_notes')
  second.references = moveItem(second.references, 0, 1)
  assert.equal(m.presets[0].references[1].model, 'review')
  assert.deepEqual(mixtures(mixturePatch(clone, m)), clone)
  assert.throws(() => copyPreset(clone, 'EXTRA notes'), /different/)
  second.aggregator.provider = 'MoA'
  assert.match(mixtureIssue(clone), /cannot use/)
  assert.throws(() => mixturePatch(clone, m))
  second.aggregator.provider = 'fixture'
  const next = removePreset(clone, 'daily')
  assert.equal(next.default, 'extra_notes')
  assert.equal(next.active, '')
  assert.throws(() => removePreset(next, 'extra_notes'), /at least/)
})

test('reconcile older fallbacks without dropping credentials, unknown fields, order or other config', async () => {
  const first = { provider: 'fixture', model: 'studio', notes: 'keep', api_key: 'hidden-1' }
  const older = { model: 'review', provider: 'fixture', api_key: 'hidden-2' }
  const cfg: Row = {
    fallback_providers: [first, 'fixture:draft'],
    fallback_model: older,
    other: { keep: true },
  }
  const calls: HttpRequest[] = []
  const run = modelSettings(async (q) => {
    if (q.method === 'GET') return cfg
    calls.push(q)
    const p = record(q.body)
    assert.deepEqual(p.unset, [['fallback_model']])
    assert.deepEqual(Object.keys(record(p.config)), ['fallback_providers'])
    Object.assign(cfg, p.config)
    delete cfg.fallback_model
    return { ok: true }
  }, owner)
  const before = await run(get('fallbacks'))
  const list = fallbackSettings(cfg)
  assert.doesNotMatch(JSON.stringify(before), /hidden-|api_key/)
  assert.throws(
    () => backupPatch([{ ...list.entries[0], provider: 'other' }], cfg.fallback_providers),
    /saved credentials/,
  )
  assert.throws(() => backupPatch([list.entries[0], list.entries[0]], cfg.fallback_providers))
  const edit: ModelEdit = { area: 'fallbacks', entries: [list.legacy!, ...list.entries.reverse()] }
  await assert.rejects(run(write(edit, before.revision)), /older fallback/)
  await run(write({ ...edit, reconcile: true }, before.revision))
  assert.deepEqual(cfg.fallback_providers, [older, 'fixture:draft', first])
  assert.equal(calls.length, 1)
  assert.equal(fallbackSettings({ fallback_model: 'fixture:review' }).legacy!.model, 'review')
})

test('subagent defaults distinguish inherited, disabled and ordered fallbacks and write changed fields only', () => {
  const cfg = {
    delegation: {
      provider: 'fixture',
      model: 'draft',
      max_spawn_depth: 3,
      backend: 'model_map',
      api_key: 'hidden',
    },
  }
  const d = delegation(cfg)
  assert.equal(d.fallbacks, undefined)
  const updated = { ...d, fallbacks: [], limits: { ...d.limits, max_spawn_depth: 2 } }
  assert.deepEqual(delegationPatch(updated, cfg), {
    delegation: { fallback_providers: [], max_spawn_depth: 2 },
  })
  assert.throws(
    () => delegationPatch({ ...d, endpoint: 'https://elsewhere.invalid' }, cfg),
    /saved subagent key/,
  )
  assert.throws(() => delegationPatch({ ...d, limits: { ...d.limits, max_spawn_depth: 0 } }, cfg), /limit/)
  const withBackups = {
    delegation: { ...cfg.delegation, fallback_providers: [{ provider: 'fixture', model: 'review' }] },
  }
  assert.deepEqual(delegationPatch(d, withBackups), { delegation: { fallback_providers: null } })
})

test('routing preserves masked credentials through renames and refuses silent moves and unsupported Daybreak', () => {
  const route = {
    name: 'fast',
    description: 'Short messages',
    provider: 'codex',
    model: 'draft',
    api_key: 'hidden-preview',
    custom: true,
  }
  const raw = {
    backends: [{ name: 'model_map', route_keys: ['daybreak'] }],
    model_map: { options: [route], default: 'fast' },
  }
  const r = routes(raw)
  assert.doesNotMatch(JSON.stringify(r), /hidden-preview|api_key/)
  const change = { ...r.models.options[0], name: 'quick', daybreak: true }
  const map = { options: [change], default: 'quick' }
  const patch = routesPatch(map, r, raw)
  assert.equal(patch.options[0].original_name, 'fast')
  assert.equal(patch.options[0].api_key, route.api_key)
  assert.equal(patch.options[0].custom, true)
  assert.equal(patch.options[0].daybreak, true)
  assert.throws(() => routesPatch(map, { ...r, backends: [] }, raw), /Daybreak/)
  assert.throws(() => routesPatch({ ...map, default: 'fast' }, r, raw), /default route/)
  change.endpoint = 'https://other.invalid'
  assert.throws(() => routesPatch(map, r, raw), /saved one/)
  change.clearKey = true
  assert.ok(!Object.hasOwn(routesPatch(map, r, raw).options[0], 'api_key'))
})

test('unavailable routing plugins can recover to Default on legacy gateways without changing stored routes', async () => {
  const cfg = { delegation: { backend: 'missing', backends: { extra: { saved: true } } } }
  const run = modelSettings(async (q) => {
    if (q.path === '/api/delegation/routing') throw new GatewayHttpError(404)
    if (q.method === 'GET') return cfg
    assert.deepEqual(q.body, { config: { delegation: { backend: 'default' } } })
    cfg.delegation.backend = 'default'
    return { ok: true }
  }, owner)
  const old = await run(get('routing'))
  await assert.rejects(
    run(write({ area: 'routing', part: 'backend', backend: 'missing' }, old.revision)),
    /unavailable/,
  )
  await run(write({ area: 'routing', part: 'backend', backend: 'default' }, old.revision))
  assert.equal(cfg.delegation.backend, 'default')
})

test('model settings can be found directly on connected gateways while local recovery keeps its own routes', () => {
  const host = { gatewayName: 'Studio' } as HostInfo
  for (const id of ['helpers', 'routing', 'delegation', 'fallbacks', 'mixture']) {
    assert.ok(canOpenAgent(host, 'model', id))
    assert.ok(agentResults(id).some((row) => row[1] === id))
    assert.ok(!agentResults(id, true).some((row) => row[1] === id))
  }
  assert.equal(canOpenAgent(host, 'model', 'field/fallback_providers'), false)
})
