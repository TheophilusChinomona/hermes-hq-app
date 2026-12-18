import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayReachability, reachability } from '../electron/gatewayReachability'
import { gatewayHttp } from '../electron/gatewayHttp'
import type { Hermes } from '../electron/gateway'

function read(gate: GatewayReachability) {
  const note = gate.admit()
  assert(typeof note === 'function')
  return note
}

test('one probe at a time across reads, delay doubles to thirty seconds, and a real HTTP answer resets it', () => {
  let now = 0
  const gate = new GatewayReachability(() => now)
  read(gate)(503)
  for (const delay of [2000, 4000, 8000, 16000, 30000, 30000]) {
    now += delay - 1
    assert.equal(gate.admit(), 'offline')
    now++
    const probe = read(gate)
    assert.equal(gate.admit(), 'offline')
    probe('unreachable')
  }
  gate.wake()
  read(gate)(403)
  read(gate)('timeout')
  assert.equal(gate.admit(), 'offline')
  now += 2000
  read(gate)(200)
  read(gate)(404)
})

test('open sockets tolerate individual outages and hold only after consecutive timeouts', () => {
  const gate = new GatewayReachability(() => 123)
  gate.socket(true)
  read(gate)(502)
  read(gate)('unreachable')
  read(gate)('timeout')
  read(gate)('timeout')
  read(gate)(401)
  for (let n = 0; n < 3; n++) read(gate)('timeout')
  assert.equal(gate.admit(), 'stall')
  gate.wake()
  const prior = read(gate)
  gate.socket(false)
  gate.socket(true)
  prior('timeout')
  read(gate)('timeout')
  read(gate)('timeout')
  read(gate)(200)
  gate.reconnect()
  gate.reconnect()
  assert.equal(typeof gate.admit(), 'function')
  gate.reconnect()
  assert.equal(gate.admit(), 'offline')
  gate.socket(true)
  read(gate)(200)
})

test('different Bots keep independent reachability. A write proceeds once without replay during backoff', async () => {
  const clients = { one: {}, two: {} }
  const get = (id: string) => clients[id as keyof typeof clients]
  const fake = { client: get } as unknown as Hermes
  const calls: string[] = []
  let status = 504
  const service = gatewayHttp(fake, async (url, options) => {
    calls.push(options!.method + ' ' + url)
    return Response.json({ ok: true }, { status })
  })
  const request = { profile: 'one', path: '/api/cron/jobs' }
  await assert.rejects(service(request), /Gateway service unavailable/)
  status = 200
  await assert.rejects(service({ ...request, path: '/api/profiles' }), /gateway is offline/)
  await service({ ...request, profile: 'two' })
  await service({ ...request, method: 'POST', body: { name: 'Example task' } })
  assert.equal(calls.length, 3)
  assert.equal(calls.filter((c) => c.startsWith('POST')).length, 1)
  reachability(clients.one).wake()
  await service(request)
  await service(request)
  assert.equal(calls.length, 5)
})
