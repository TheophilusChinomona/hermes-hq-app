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

test('agent-scoped sections reject mismatched, empty or null agentId and drop foreign rows', async () => {
  for (const badAgent of ['other', '', null]) {
    await assert.rejects(
      clawSection(async () => ({ agentId: badAgent, skills: [{ name: 'ok' }] }), { profile: 'studio', section: 'skills' }),
      /changed/,
    )
    await assert.rejects(
      clawSection(async () => ({ agentId: badAgent, results: [{ path: 'a.md', snippet: 'x' }] }), {
        profile: 'studio',
        section: 'memory',
        query: 'note',
      }),
      /changed/,
    )
    await assert.rejects(
      clawSection(async () => ({ agentId: badAgent, content: 'dream' }), { profile: 'studio', section: 'dreams' }),
      /changed/,
    )
    await assert.rejects(
      clawSection(async () => ({ agentId: badAgent, files: [{ name: 'SOUL.md' }] }), { profile: 'studio', section: 'files' }),
      /changed/,
    )
    await assert.rejects(
      clawSection(
        async (method) =>
          method === 'agents.files.list'
            ? { files: [{ name: 'SOUL.md' }] }
            : { file: { name: 'SOUL.md', agentId: badAgent, content: 'secret' } },
        { profile: 'studio', section: 'files', query: 'SOUL.md' },
      ),
      /changed/,
    )
  }
  assert.deepEqual(
    await clawSection(
      async () => ({
        skills: [
          { name: 'mine', agentId: 'studio' },
          { name: 'foreign', agentId: 'other' },
          { name: 'empty', agentId: '' },
          { name: 'nul', agentId: null },
        ],
      }),
      { profile: 'studio', section: 'skills' },
    ),
    [{ name: 'mine', detail: '' }],
  )
  assert.deepEqual(
    await clawSection(
      async () => ({
        results: [
          { path: 'mine.md', snippet: 'ok' },
          { path: 'foreign.md', agentId: 'other', snippet: 'no' },
          { path: 'empty.md', agentId: '', snippet: 'no' },
        ],
      }),
      { profile: 'studio', section: 'memory', query: 'ok' },
    ),
    [{ name: 'mine.md', detail: 'ok' }],
  )
  assert.deepEqual(
    await clawSection(
      async () => ({
        files: [
          { name: 'SOUL.md' },
          { name: 'FOREIGN.md', agentId: 'other' },
          { name: 'EMPTY.md', agentId: null },
        ],
      }),
      { profile: 'studio', section: 'files' },
    ),
    [{ name: 'SOUL.md', detail: '', file: 'SOUL.md' }],
  )
})
