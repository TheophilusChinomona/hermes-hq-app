import test from 'node:test'
import assert from 'node:assert/strict'
import { skillHub, type SkillHubRequest } from '../electron/skillHub'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { allowsRead } from '../src/shared/readOnly'

function fixture(answers: Record<string, unknown[]>) {
  const calls: HttpRequest[] = []
  let waits = 0
  const run = skillHub(
    async (q) => {
      calls.push(q)
      const list = answers[(q.method ?? 'GET') + ' ' + q.path]
      if (!list) throw new GatewayHttpError(404)
      return (list.length > 1 ? list.shift() : list[0]) as Record<string, unknown>
    },
    async () => {
      waits++
    },
  )
  return { run, calls, waits: () => waits }
}
const installed = [
  {
    skills: [
      { name: 'print', provenance: 'hub' },
      { name: 'calendar', provenance: 'bundled' },
    ],
  },
]

test('uninstall is limited to hub skills and waits for the gateway action', async () => {
  const { run, calls, waits } = fixture({
    'GET /api/skills': installed,
    'POST /api/skills/hub/uninstall': [{ name: 'skills-uninstall' }],
    'GET /api/actions/skills-uninstall/status': [
      { running: true },
      { running: false, exit_code: 0, lines: [] },
    ],
  })
  assert.deepEqual(await run({ profile: 'otto', action: 'installed' }), { installed: ['print'] })
  await assert.rejects(run({ profile: 'otto', action: 'uninstall', name: 'calendar' }), /Skills Hub/)
  assert.equal(
    calls.some((c) => c.method === 'POST'),
    false,
  )
  await run({ profile: 'otto', action: 'uninstall', name: 'print' })
  assert.equal(waits(), 1)
  assert.deepEqual(
    calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body, c.profile, c.includeDefaultProfile]),
    [['/api/skills/hub/uninstall', { name: 'print' }, 'otto', true]],
  )
  assert.deepEqual(calls.at(-1)!.query, { lines: '200' })
})

test('updates are listed once each and Update All reports the gateway’s own reason for failing', async () => {
  const { run } = fixture({
    'GET /api/skills/hub/updates': [
      {
        updates: [
          { name: 'print', identifier: 'demo/print', source: 'demo' },
          { name: 'print', identifier: 'demo/print' },
          { name: 'draw' },
          {},
        ],
      },
    ],
    'POST /api/skills/hub/update': [{ name: 'skills-update' }],
    'GET /api/actions/skills-update/status': [
      {
        running: false,
        exit_code: 1,
        lines: ['one', 'two', '', 'three', 'api_key=sk-abcdefghijklmnopqrstuvwxyz123456'],
      },
    ],
  })
  assert.deepEqual(await run({ profile: 'ivy', action: 'updates' }), {
    updates: [
      { name: 'print', id: 'demo/print', source: 'demo' },
      { name: 'draw', id: 'draw', source: '' },
    ],
  })
  await assert.rejects(run({ profile: 'ivy', action: 'update' }), (e: Error) => {
    assert.match(e.message, /^two\nthree\n/)
    assert.doesNotMatch(e.message, /abcdefghijklmnop/)
    return true
  })
})

test('old gateways, unsafe action names and other actions are refused', async () => {
  const { run } = fixture({ 'POST /api/skills/hub/update': [{ name: '../secrets' }] })
  await assert.rejects(
    run({ profile: 'ivy', action: 'updates' }),
    /doesn’t support checking for skill updates/,
  )
  await assert.rejects(run({ profile: 'ivy', action: 'update' }), /didn’t finish/)
  await assert.rejects(run({ profile: '../x', action: 'updates' }), /available Bot/)
  await assert.rejects(
    run({ profile: 'ivy', action: 'erase' } as unknown as SkillHubRequest),
    /Choose a skill action/,
  )
  for (const action of ['installed', 'updates']) assert.equal(allowsRead('skillHub', { action }), true)
  for (const action of ['update', 'uninstall', 'other'])
    assert.equal(allowsRead('skillHub', { action }), false)
})
