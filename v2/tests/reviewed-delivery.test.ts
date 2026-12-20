import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { reviewedDelivery } from '../electron/reviewedDelivery'
import { localSource } from '../electron/connection'

test('one-time channel confirmations cover recipient, profile, platform and saved revision', async () => {
  let sends = 0,
    now = 0
  const perform = reviewedDelivery(
    async (q) => {
      if (q.ticket) sends++
      return { message: 'fixture' }
    },
    () => now,
  )
  const request = { profile: 'sam', platform: 'slack', recipient: 'D12345', revision: '1' }
  for (const field of Object.keys(request)) {
    const { ticket } = await perform(request)
    await assert.rejects(perform({ ...request, ticket, [field]: 'other' }), /Review/)
    await assert.rejects(perform({ ...request, ticket }), /Review/)
  }
  const first = await perform(request)
  now += 120001
  await assert.rejects(perform({ ...request, ticket: first.ticket }), /Review/)
  assert.equal(sends, 0)
  const { ticket } = await perform(request)
  const results = await Promise.allSettled([perform({ ...request, ticket }), perform({ ...request, ticket })])
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'rejected'],
  )
  assert.equal(sends, 1)
})

test('Hermes routes messages to a fake adapter and a stubbed GitHub CLI in an isolated home', (t) => {
  const install = localSource()
  if (!install) return t.skip('Needs Hermes')
  const temp = mkdtempSync(join(tmpdir(), 'hq-routing-'))
  try {
    const output = execFileSync(
      install.python,
      ['-I', resolve('tests/support/test-delivery.py'), install.root, resolve('electron/agent.py'), temp],
      {
        // Let bootstrap find the fixture's selected dependency environment.
        // test-delivery.py switches to the empty home before importing adapters.
        env: { HOME: resolve(install.base, '..'), PATH: '/usr/bin:/bin', HERMES_DISABLE_LAZY_INSTALLS: '1' },
        timeout: 80000,
        encoding: 'utf8',
      },
    )
    assert.match(output, /deliveries verified/)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
