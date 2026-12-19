import test from 'node:test'
import assert from 'node:assert/strict'
import { clawSection } from '../electron/clawSections'
import { canOpenAgent } from '../src/shared/availability'
import type { HostInfo } from '../src/shared/types'
test('the installed plugin view omits suggestions while keeping legacy entries', async () => {
  const plugins = [{ id: 'ink', installed: false }, { id: 'paper', installed: true }, { id: 'binding' }]
  const items = await clawSection(async () => ({ plugins }), { profile: 'studio', section: 'plugins' })
  assert.deepEqual(
    items.map((item) => item.name),
    ['paper', 'binding'],
  )
})
test('OpenClaw file reads require a listed Markdown file and a scoped agent', async () => {
  const calls: string[] = []
  const read = async (method: string, params?: Record<string, unknown>) => {
    calls.push(method)
    assert.equal(params?.agentId, 'studio')
    return method === 'agents.files.list'
      ? { files: [{ name: 'SOUL.md' }, { name: '../bad.md' }, { name: '.env' }] }
      : { file: { name: 'SOUL.md', content: 'token=hidden-value' } }
  }
  const q = { profile: 'studio', section: 'files' } as const
  await assert.rejects(clawSection(read, { ...q, query: '../bad.md' }))
  assert.equal(calls.length, 1)
  assert.deepEqual(await clawSection(read, { ...q, query: 'SOUL.md' }), [
    { name: 'SOUL.md', detail: 'token=[redacted]' },
  ])
  assert.deepEqual(calls, ['agents.files.list', 'agents.files.list', 'agents.files.get'])
})
test('OpenClaw device projection excludes tokens and Hermes maintenance is scoped to Hermes', async () => {
  const rows = await clawSection(async () => ({ paired: [{ displayName: 'Office', tokens: ['private'] }] }), {
    profile: 'demo',
    section: 'devices',
  })
  assert.deepEqual(rows, [{ name: 'Office', detail: '' }])
  const host = { gatewayName: 'Test', engine: 'openclaw' } as HostInfo
  assert.equal(canOpenAgent(host, 'system', 'maintenance'), false)
  assert.equal(canOpenAgent(host, 'system', 'files'), true)
  assert.equal(canOpenAgent({ gatewayName: 'Remote' } as HostInfo, 'system', 'maintenance'), true)
})
test('the job list says when the gateway turned a job off', async () => {
  const autoDisabled = { reason: 'schedule-errors', consecutiveErrors: 3 }
  const jobs = [
    { id: 'a', name: 'Brief', enabled: false, state: { autoDisabled } },
    { id: 'b', name: 'Notes', enabled: false, state: {} },
  ]
  assert.deepEqual(await clawSection(async () => ({ jobs }), { profile: 'studio', section: 'jobs' }), [
    { name: 'Brief', detail: 'Paused · Turned off by the gateway after 3 schedule errors' },
    { name: 'Notes', detail: 'Paused' },
  ])
})
