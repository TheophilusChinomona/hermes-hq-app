import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewaySourceBroker } from '../electron/gatewaySourceBroker'

function fixture() {
  const sources = ['A', 'B'].map(id => ({ id, name: 'Jasper', generation: '1', permissions: 'write',
    read: async () => ({ state: 'online' as const, bots: [] }), close() {} }))
  const broker = new GatewaySourceBroker(() => sources)
  return { sources, broker }
}

test('owner lease resolves identical Jasper identities to B only, independent of title or selection', async () => {
  const { broker, sources } = fixture()
  const calls: string[] = []
  const lease = broker.conversation('B', id => ({ send: async () => { calls.push(id) } }))
  sources[1].name = 'Renamed Jasper'
  await lease.run(client => client.send())
  assert.deepEqual(calls, ['B'])
  lease.close()
})

test('owner generation, permission changes and A → B → A reject stale operations without fallback', async () => {
  for (const change of ['generation', 'permissions', 'offline'] as const) {
    const { broker, sources } = fixture()
    let calls = 0
    const lease = broker.conversation('B', () => ({ send: async () => { calls++ } }))
    if (change === 'offline') broker.offline('B')
    else sources[1][change] = '2'
    await assert.rejects(lease.run(client => client.send()), /changed/)
    assert.equal(calls, 0)
    lease.close()
  }
})

test('a lease revoked during an await cannot publish a result or start the next operation', async () => {
  const { broker, sources } = fixture()
  const lease = broker.conversation('B', () => ({}))
  await assert.rejects(lease.run(async () => { sources[1].generation = '2'; return 'old' }), /changed/)
  await assert.rejects(lease.run(async () => 'new'), /changed/)
  lease.close()
})
