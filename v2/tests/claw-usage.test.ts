import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workbench } from './support/claw-tools'

test('Gateway usage joins partial daily totals without double counting and scopes both queries together', async () => {
  const a = workbench({
    'sessions.usage': () => ({
      aggregates: {
        daily: [{ date: '2026-01-02', messages: 6 }],
        sessionCount: 3,
        modelDaily: [
          { model: 'writer', tokens: 30 },
          { model: 'writer', tokens: 6, cost: 0.25 },
        ],
        tools: { tools: [{ name: 'Proofreader', count: 3 }] },
      },
    }),
    'usage.cost': () => ({
      totals: { input: 20, output: 10, cacheRead: 5, cacheWrite: 1, totalCost: 0.25 },
      daily: [{ date: '2026-01-02', input: 20, cacheRead: 5, output: 10, cacheWrite: 1 }],
    }),
  })
  const page = await a.open('usageReport')
  assert.deepEqual(a.sent('sessions.usage'), [{ agentId: 'main', limit: 1000, range: '30d' }])
  assert.deepEqual(a.sent('usage.cost'), [{ agentId: 'main', days: 30 }])
  const records = page.groups.flatMap((g) => g.rows)
  assert.equal(records.find((r) => r.title === 'Tokens')?.detail, '36')
  assert.deepEqual(records.find((r) => r.chart)?.chart?.points, [{ label: '2026-01-02', value: 36 }])
  assert.deepEqual(records.find((r) => r.title === 'Daily totals')?.table?.rows, [
    ['2026-01-02', '36', '6', '—'],
  ])
  assert.equal(records.find((r) => r.title === 'By model')?.table?.rows[0][1], '36')
  assert.equal(records.find((r) => r.title === 'Proofreader')?.detail, '3')
  a.state.writable = false
  a.methods['usage.cost'] = () => {
    throw Error('Unavailable')
  }
  const all = await a.visit(page, 'Change report', { range: '90d', scope: 'all' })
  assert.deepEqual(a.sent('sessions.usage').at(-1), { agentScope: 'all', limit: 1000, range: '90d' })
  assert.deepEqual(a.sent('usage.cost').at(-1), { agentScope: 'all', days: 90 })
  assert.ok(JSON.stringify(all).includes('Based on session data'))
  a.service.clear()
})
