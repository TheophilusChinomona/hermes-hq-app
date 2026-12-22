import { GBrainStatusCache } from '../src/shared/gbrainAvailability'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gbrainService } from '../electron/gbrain'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { railAvailable, visibleRail } from '../src/shared/rail'
import type { HostInfo } from '../src/shared/types'

const id = 'plugin-page.hermes-hq-gbrain'
test('discovery coalesces reads, scopes owners and profiles, expires unknown results and fences cleared flights', async () => {
  const cache = new GBrainStatusCache(100)
  let finish!: (value: { installed: boolean }) => void
  let calls = 0
  const load = () => { calls++; return new Promise<{ installed: boolean }>(resolve => { finish = resolve }) }
  const first = cache.read('gateway-a', 'ivy', load, 0)
  assert.equal(cache.read('gateway-a', 'ivy', load, 0), first)
  assert.equal(calls, 1)
  cache.clear()
  finish({ installed: true })
  assert.equal(await first, undefined)
  assert.equal(await cache.read('gateway-a', 'ivy', async () => ({ installed: true }), 0), true)
  assert.equal(await cache.read('gateway-b', 'ivy', async () => ({ installed: false }), 0), false)
  assert.equal(await cache.read('gateway-a', 'otto', async () => ({ installed: false }), 0), false)
  assert.equal(await cache.read('gateway-a', 'ivy', async () => { throw Error('offline') }, 101), undefined)
  assert.equal(await cache.read('gateway-a', 'ivy', async () => ({ installed: true }), 102), undefined)
  assert.equal(await cache.read('gateway-a', 'ivy', async () => ({ installed: true }), 202), true)
})
const host = { platform: 'darwin', nativeWorkspace: true } as HostInfo
const probe = (reply: () => Promise<Record<string, unknown>>) => gbrainService(reply, () => 'fixture', async () => ({ plugins: [] }), () => false)

test('GBrain More, direct routes and stored pins need positive installation', () => {
  const prefs = { workspacePins: [], nativePins: [id] }
  assert.equal(railAvailable(id, host), false)
  assert.ok(!visibleRail(prefs, host).includes(id))
  assert.equal(railAvailable(id, { ...host, gbrainProfile: 'ivy', gbrainInstalled: { ivy: true } }), true)
  assert.equal(railAvailable(id, { ...host, engine: 'openclaw', gbrainProfile: 'ivy', gbrainInstalled: { ivy: true } }), false)
  assert.equal(railAvailable(id, { ...host, gbrainProfile: 'atlas', gbrainInstalled: { ivy: true } }), false)
  assert.deepEqual(prefs.nativePins, [id])
})
test('authenticated status, not the plugin manifest, proves installation even when not ready', async () => {
  const api = probe(async () => ({ installed: true, ready: false }))
  assert.equal((await api({ profile: 'ivy', action: 'status' })).installed, true)
  const absent = probe(async () => { throw new GatewayHttpError(404) })
  assert.equal((await absent({ profile: 'ivy', action: 'status' })).installed, false)
})
test('auth and server failures remain unknown, and malformed booleans never become installed', async () => {
  for (const code of [401, 403, 500, 503]) {
    await assert.rejects(probe(async () => { throw new GatewayHttpError(code) })({ profile: 'ivy', action: 'status' }))
  }
  for (const installed of [undefined, 'true', 1, false]) {
    assert.notEqual((await probe(async () => ({ installed, ready: false }))({ profile: 'ivy', action: 'status' })).installed, true)
  }
})
