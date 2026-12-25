import test from 'node:test'
import assert from 'node:assert/strict'
import { pluginManager, type PluginOutcomes } from '../electron/plugins'
import type { Hermes } from '../electron/gateway'
import type { PluginsManageParams } from '../vendor/hermes/gateway-contract.generated'
import { allowsRead } from '../src/shared/readOnly'

const profile = 'jasper'
const plugin = (name: string, patch: Record<string, unknown> = {}) => ({
  key: name,
  name,
  version: '1',
  status: 'enabled',
  source: 'user',
  update_available: true,
  catalog_version: '2',
  catalog_sha: '2'.repeat(40),
  installed_sha: '1'.repeat(40),
  ...patch,
})
function setup(rows: ReturnType<typeof plugin>[], answer: (q: PluginsManageParams) => unknown, owner?: () => string, file?: Parameters<typeof pluginManager>[2]) {
  const calls: PluginsManageParams[] = []
  const manage = pluginManager({
    client: () => ({
      request: async (method: string, q: PluginsManageParams) => {
        assert.equal(method, 'plugins.manage')
        calls.push(q)
        return q.action === 'list' ? { plugins: structuredClone(rows) } : answer(q)
      },
    }),
  } as unknown as Hermes, owner, file)
  const confirm = (token?: string) => manage({ profile, action: 'confirm', token: token! })
  return { manage, confirm, calls }
}
test('automatic checks are cached reads, never installations, and a manual check surfaces unavailable versions', async () => {
  const rows = [
    plugin('art'),
    plugin('music', { pinned_sha: 'a'.repeat(40) }),
    plugin('voice', { source: 'bundled' }),
  ]
  const { manage, calls } = setup(rows, (q) =>
    q.action === 'auto_update'
      ? { auto_apply: true, check_hours: 24 }
      : { plugins: rows, check_results: [{ name: 'art', reason: 'Not reachable', update_available: null }] },
  )
  const summary = await manage({ profile, action: 'summary' })
  assert.deepEqual(calls, [{ action: 'list' }])
  assert.deepEqual(
    summary.plugins?.map((r) => r.updatable),
    [true, false, false],
  )
  assert.equal(allowsRead('managePlugin', { action: 'summary' }), true)
  for (const action of ['check', 'prepare', 'prepare-updates', 'confirm', 'automatic'])
    assert.equal(allowsRead('managePlugin', { action }), false)
  const fresh = await manage({ profile, action: 'check' })
  assert.deepEqual(fresh.lines, ['art · Not reachable'])
  assert.equal(fresh.hours, 24)
  assert.equal(fresh.automatic, true)
  await assert.rejects(manage({ profile, action: 'automatic', before: false, enabled: true }), /changed/)
  assert.ok(calls.every((c) => c.enable === undefined))
})
test('a reviewed batch applies exactly those unpinned, unambiguous versions and reports partial results', async () => {
  const rows = [
    plugin('art'),
    plugin('mail'),
    plugin('agenda'),
    plugin('stock', { pinned_sha: 'f'.repeat(40) }),
    plugin('music'),
    plugin('music', { key: 'music2' }),
  ]
  const { manage, confirm, calls } = setup(rows, (q) => {
    if (q.name === 'art') {
      rows.push(plugin('added'))
      return { ok: true, restart_required: true }
    }
    if (q.name === 'mail') return { ok: false, consent_required: true, delta_lines: ['address book'] }
    return { ok: false, scan_blocked: true }
  })
  const review = await manage({ profile, action: 'prepare-updates' })
  assert.equal(review.lines.length, 3)
  assert.equal(calls.length, 1)
  const result = await confirm(review.token)
  assert.equal(result.restart, true)
  assert.equal(result.partial, true)
  assert.match(result.description, /1 of 3/)
  assert.match(result.lines.join(' '), /permissions.*safety check/)
  assert.deepEqual(
    calls.filter((c) => c.action !== 'list'),
    ['art', 'mail', 'agenda'].map((name) => ({ action: 'update', name })),
  )
  await assert.rejects(confirm(review.token), /Review/)
})
test('an updated catalog, a moved pin or an ambiguous name invalidates an outstanding change', async () => {
  const rows = [plugin('notes'), plugin('mail')]
  const { manage, confirm, calls } = setup(rows, () => ({ ok: true }))
  const batch = await manage({ profile, action: 'prepare-updates' })
  rows[1].catalog_sha = '3'.repeat(40)
  await assert.rejects(confirm(batch.token), /changed/)
  const review = await manage({ profile, action: 'prepare', key: 'mail', change: 'remove' })
  rows.push(plugin('mail', { key: 'catalog/mail' }))
  await assert.rejects(confirm(review.token), /again/)
  const hold = await manage({ profile, action: 'prepare', key: 'notes', change: 'update' })
  rows[0] = plugin('notes', { pinned_sha: 'f'.repeat(40) })
  await assert.rejects(confirm(hold.token), /changed/)
  assert.ok(calls.every((c) => c.action === 'list'))
})
test('new permissions require a second fresh review, a scan failure never enables force', async () => {
  const rows = [plugin('art')]
  const { manage, confirm, calls } = setup(rows, (q) =>
    q.accept_capabilities
      ? { ok: false, scan_blocked: true }
      : {
          ok: false,
          consent_required: true,
          delta_lines: ['Files in shared folder'],
          sha: rows[0].catalog_sha,
        },
  )
  const change = await manage({ profile, action: 'prepare', key: 'art', change: 'update' })
  const consent = await confirm(change.token)
  assert.deepEqual(consent.lines, ['Files in shared folder'])
  assert.equal(
    calls.some((c) => c.accept_capabilities),
    false,
  )
  rows[0].catalog_sha = '3'.repeat(40)
  await assert.rejects(confirm(consent.token), /changed/)
  const fresh = await manage({ profile, action: 'prepare', key: 'art', change: 'update' })
  const next = await confirm(fresh.token)
  assert.equal((await confirm(next.token)).outcome, 'blocked')
  assert.equal(calls.filter((c) => c.accept_capabilities).length, 1)
  assert.ok(calls.every((c) => !c.force))
})

import { addOnTarget, countsForPluginBadge } from '../src/shared/plugins'

test('the update badge leaves the current and legacy HQ add-ons to their own updater', () => {
  const names = ['hermes-hq-push', 'hermes-hq-browser', 'dispatch-push', 'dispatch-browser', 'calendar']
  assert.deepEqual(names.filter(countsForPluginBadge), ['calendar'])
})

test('unchanged and computer-only targets stop repeating without suppressing a new revision or another Bot', async () => {
  const rows = [plugin('calendar'), plugin('mail'), plugin('hermes-hq-push')]
  const { manage, confirm, calls } = setup(rows, q => q.name === 'mail'
    ? { ok: false, error: 'mail declares new Python dependencies (example)' }
    : { ok: true, unchanged: true })
  const review = await manage({ profile, action: 'prepare-updates' })
  assert.equal(review.lines.length, 2)
  const result = await confirm(review.token)
  assert.deepEqual(result.computer, ['mail'])
  assert.deepEqual(calls.filter(c => c.action === 'update').map(c => c.name), ['calendar','mail'])
  const flags = async (id = profile) => (await manage({ profile: id, action: 'summary' })).plugins!.map(p => p.updatable)
  assert.deepEqual(await flags(), [false,false,true])
  assert.deepEqual(await flags('other'), [true,true,true])
  rows[0].catalog_sha = 'c'.repeat(40)
  assert.deepEqual(await flags(), [true,false,true])
})

test('an update review cannot be confirmed for the same Bot name on another account', async () => {
  let account = 'first'
  const { manage, confirm, calls } = setup([plugin('calendar')], () => ({ ok: true }), () => account)
  const review = await manage({ profile, action: 'prepare', key: 'calendar', change: 'update' })
  account = 'second'
  await assert.rejects(confirm(review.token), /Review/)
  assert.ok(calls.every(c => c.action === 'list'))
})

test('HQ add-on minimums follow the main Bot and ignore unrelated plugins', () => {
  assert.equal(addOnTarget('dispatch-push', '0.9.93', true), '0.9.94')
  assert.equal(addOnTarget('dispatch-push', '0.9.93', false), undefined)
  assert.equal(addOnTarget('hermes-hq-browser', '3.9.1', false), '3.13.2')
  assert.equal(addOnTarget('hermes-hq-browser', '3.13.1', true), '3.13.2')
  assert.equal(addOnTarget('hermes-hq-browser', '3.13.2', true), undefined)
  assert.equal(addOnTarget('hermes-hq-browser', '3.14.0', false), undefined)
  assert.equal(addOnTarget('browser', '1.0.0', true), undefined)
})

test('only the same installed target remains suppressed across restarts, without saving account or plugin names', async () => {
  const rows = [plugin('calendar'), plugin('mail')]
  let saved: PluginOutcomes = []
  const file = { read: () => saved, save: (next: PluginOutcomes) => { saved = next } }
  const launch = () => setup(rows, q => {
    if (q.name === 'mail') throw Error('mail declares new Python dependencies')
    return { ok: true, unchanged: true }
  }, () => 'studio', file)
  const { manage, confirm } = launch()
  await confirm((await manage({ profile, action: 'prepare-updates' })).token)
  assert.equal(saved.length, 2)
  assert.doesNotMatch(JSON.stringify(saved), /studio|calendar|mail|jasper/)
  const summary = async () => (await launch().manage({ profile, action: 'summary' })).plugins!
  const held = await summary()
  assert.deepEqual(held.map(p => p.updatable), [false, false])
  assert.equal(held[1].needsComputer, true)
  rows[0].update_available = false
  rows.pop()
  await summary()
  assert.deepEqual(saved, [])
  rows[0].update_available = true
  assert.equal((await summary())[0].updatable, true)
})

test('repository installs can stay off, replace a copy and pin one commit, and every option is reviewed', async () => {
  const sha = 'a'.repeat(40)
  let already = true
  const { manage, confirm, calls } = setup([], (q) => {
    if (q.action === 'inspect') return { ok: true, agent: true, sha, agent_name: 'Notes' }
    if (already && !q.force) throw Object.assign(Error('notes'), { code: 4090 })
    return { ok: true }
  })
  const inspect = (options?: object, catalog = false) =>
    manage({ profile, action: 'inspect', source: catalog ? 'notes' : 'studio/notes', catalog, options })
  const plain = await inspect()
  assert.equal((await confirm(plain.token)).description, 'studio/notes is already installed. Turn on Replace If Already Installed to install it again.')
  assert.deepEqual(calls.at(-1), { identifier: 'studio/notes', action: 'install', enable: true, inspected_sha: sha })
  const review = await inspect({ enable: false, force: true, ref: sha })
  assert.deepEqual(calls.at(-1), { action: 'inspect', identifier: 'studio/notes', ref: sha })
  assert.match(review.description, /switched off/)
  assert.match(review.lines.join(' '), /Pinned to this commit.*Replaces the installed copy/)
  assert.equal((await confirm(review.token)).outcome, 'done')
  assert.deepEqual(calls.at(-1), { identifier: 'studio/notes', ref: sha, action: 'install', enable: false, force: true, inspected_sha: sha })
  assert.equal((await inspect({ ref: 'b'.repeat(40) })).outcome, 'blocked')
  await assert.rejects(inspect({ ref: 'main' }), /40-character/)
  await assert.rejects(inspect({ enable: 'no' }), /options/)
  already = false
  // A catalog install is always the reviewed version, switched on.
  const listed = await inspect({ enable: false, force: true, ref: sha }, true)
  await confirm(listed.token)
  assert.deepEqual(calls.at(-1), { catalog_name: 'notes', action: 'install', enable: true, inspected_sha: sha })
})
