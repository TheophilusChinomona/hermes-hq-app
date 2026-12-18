import test from 'node:test'
import assert from 'node:assert/strict'
import { pluginManager } from '../electron/plugins'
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
function setup(rows: ReturnType<typeof plugin>[], answer: (q: PluginsManageParams) => unknown) {
  const calls: PluginsManageParams[] = []
  const manage = pluginManager({
    client: () => ({
      request: async (method: string, q: PluginsManageParams) => {
        assert.equal(method, 'plugins.manage')
        calls.push(q)
        return q.action === 'list' ? { plugins: structuredClone(rows) } : answer(q)
      },
    }),
  } as unknown as Hermes)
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
