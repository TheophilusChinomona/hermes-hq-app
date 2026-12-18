import test from 'node:test'
import assert from 'node:assert/strict'
import { connectorHealth, inspectConnectors } from '../electron/connectorHealth'
import type { ServiceRpc } from '../electron/mcpAccounts'
test('connector diagnostics suppress disabled accounts and never project secrets', () => {
  const rows = inspectConnectors(
    'bot',
    {
      servers: [
        { name: 'disabled', auth: 'oauth', enabled: false, oauth_tokens_present: false },
        { name: 'login', auth: 'oauth', oauth_tokens_present: false, env: ['PRIVATE_KEY'] },
      ],
    },
    {
      servers: [
        { name: 'disabled', status: 'failed' },
        { name: 'login', status: 'failed' },
        { name: 'cli', status: 'lazy', transport: 'stdio', args: ['private-token'] },
      ],
    },
  )
  assert.deepEqual(
    rows.map((r) => r.status),
    ['disabled', 'sign-in', 'lazy'],
  )
  assert.doesNotMatch(JSON.stringify(rows), /private/i)
})
test('connector problems survive failed reads, expire, and clear after recovery or identity change', async () => {
  let time = 0,
    offline = false,
    state = 'failed',
    id = 'a'
  let saved: unknown
  const record = {
    read: () => saved as never,
    write: (raw: unknown) => {
      saved = raw
    },
    clear: () => {
      saved = undefined
    },
  }
  const rpc: ServiceRpc = async (profile, method, p) => {
    assert.equal(profile, p.profile)
    if (offline) throw Error('unavailable')
    if (method === 'mcp.servers.list') return { servers: [{ name: 'notes', enabled: true }] }
    assert.equal(method, 'mcp.servers.status')
    return { servers: [{ name: 'notes', status: state }] }
  }
  const start = () =>
    connectorHealth(
      rpc,
      () => id,
      record,
      () => time,
    )
  const read = start(),
    q = { profiles: ['studio'], refresh: true }
  assert.equal((await read(q)).pending, true)
  time = 9999
  assert.deepEqual((await read(q)).issues, [])
  time = 10001
  assert.equal((await read(q)).issues[0].name, 'notes')
  offline = true
  assert.equal((await start()(q)).issues[0].status, 'failed')
  id = 'b'
  assert.deepEqual((await start()(q)).issues, [])
  id = 'a'
  offline = false
  state = 'connected'
  assert.deepEqual((await read(q)).issues, [])
  state = 'failed'
  await read(q)
  time += 12000
  assert.equal((await read(q)).issues.length, 1)
  offline = true
  time += 86400000
  assert.deepEqual((await read(q)).issues, [])
})
test('health scans bound concurrency, reuse recent results and omit invalid Bot ids', async () => {
  let active = 0,
    peak = 0,
    total = 0
  const rpc: ServiceRpc = async () => {
    peak = Math.max(peak, ++active)
    total++
    await new Promise((r) => setImmediate(r))
    active--
    return { servers: [] }
  }
  const read = connectorHealth(rpc, (p) => p, { read: () => undefined, write: () => {}, clear: () => {} })
  const q = { profiles: ['one', 'two', 'three', 'four', 'five'] }
  assert.equal((await read(q)).checked, 5)
  await read(q)
  assert.equal(peak, 2)
  assert.equal(total, 10)
  await assert.rejects(read({ profiles: ['all'] }))
  await assert.rejects(read({ profiles: Array(31).fill('bot') }))
})
