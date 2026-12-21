import test from 'node:test'
import assert from 'node:assert/strict'
import { ViewingLease } from '../electron/viewing'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { quietProjectChats } from '../src/shared/projectChats'
import { olderRelease } from '../electron/remoteAuth'
import { CloudSleep } from '../electron/cloudSleep'
import { DirectoryReader } from '../electron/gatewayDirectory'

const chat = { profile: 'ivy', session: 'chat-1' }

test('viewing leases renew only an exact chat and withdraw an in-flight PUT before another chat', async () => {
  const calls: HttpRequest[] = []
  let resolve!: () => void
  const waiting = new Promise<void>((done) => {
    resolve = done
  })
  const lease = new ViewingLease(
    async (q) => {
      calls.push(q)
      if (calls.length === 1) await waiting
      return { ok: true }
    },
    () => true,
  )
  await lease.update({ ...chat, session: '*' })
  void lease.update(chat)
  await Promise.resolve()
  const clear = lease.update()
  resolve()
  await clear
  assert.deepEqual(
    calls.map((q) => q.method),
    ['PUT', 'DELETE'],
  )
  assert.equal(calls[0].path, calls[1].path)
  assert.deepEqual(calls[0].body, { ...chat, ttl: 45 })
  assert.equal(calls[1].body, undefined)
  await lease.update(chat)
  await lease.update(chat)
  assert.equal(calls.length, 4)
})

test('a legacy add-on is remembered and unsupported routes back off', async () => {
  const paths: string[] = []
  let supported = true
  const lease = new ViewingLease(
    async (q) => {
      paths.push(q.path)
      if (!supported || !q.path.includes('/dispatch-push/')) throw new GatewayHttpError(404)
      return {}
    },
    () => true,
  )
  await lease.update(chat)
  await lease.update()
  assert.equal(paths[1], paths[2])
  supported = false
  await lease.update(chat)
  await lease.update(chat)
  assert.equal(paths.length, 5)
})

test('quiet registrations follow project membership and keep folders local', () => {
  const levels = { '/work': 'mute', '/work/active': 'all', 'id:ivy/k': 'needsMe' }
  const prefs = { projectMembership: { '["ivy","chat-1"]': '/work', invalid: '/other' } }
  assert.deepEqual(
    quietProjectChats(prefs, levels, [
      { profile: 'ivy', sid: 'chat-2', cwd: '/work/active/folder' },
      { profile: 'ivy', sid: 'chat-3', projectId: 'k' },
    ]),
    [chat, { profile: 'ivy', session: 'chat-3' }],
  )
})

test('release gate accepts the native cutoff and ignores unknown strings', () => {
  for (const release_date of [undefined, '2026-09-20', '2026.0.1', '2026.9.21', '2026.10.1', '2025.1.32'])
    assert.equal(olderRelease({ release_date }), undefined)
  assert.deepEqual(olderRelease({ release_date: ' 2026.9.2 ', can_update_hermes: false }), {
    date: '2026.9.2',
    canUpdate: false,
  })
})

test('sleeping Cloud hosts are skipped in both directory modes until confirmed awake', async () => {
  const sleep = new CloudSleep()
  const address = 'https://TEAM.example.com'
  sleep.update([{ address, status: 'sleeping' }])
  sleep.update([{ address, status: 'unknown' }])
  let reads = 0
  const reader = new DirectoryReader(
    () => {
      reads++
      throw Error()
    },
    undefined,
    undefined,
    () => sleep.has('https://team.example.com/other'),
  )
  try {
    await reader.read(true)
    await reader.read(false)
    assert.equal(reads, 0)
    assert(!sleep.has('https://other.example.com'))
    sleep.update([{ address, status: 'running' }])
    await reader.read()
    assert.equal(reads, 1)
  } finally {
    reader.close()
  }
})

test('blur during the primary route lookup cannot start a fallback PUT', async () => {
  let active = true
  const calls: HttpRequest[] = []
  const lease = new ViewingLease(
    async (q) => {
      calls.push(q)
      active = false
      throw new GatewayHttpError(404)
    },
    () => active,
  )
  await lease.update(chat)
  assert.equal(calls.length, 1)
})

test('only the visible stored chat reports presence, including a foreground side chat', async () => {
  const { viewingChat } = await import('../src/viewing')
  const state = {
    status:'online', host:{platform:'darwin'}, key:'main', bots:[{id:'ivy'}],
    threads:{ main:{profile:'ivy',sid:'chat-1',draft:'private'}, other:{profile:'ivy',sid:'side'} },
  } as unknown as import('../src/store').State
  assert.deepEqual(viewingChat(state,true), chat)
  assert.equal(viewingChat(state,false),undefined)
  assert.equal(viewingChat({...state,gatewayOpen:true},true),undefined)
  assert.deepEqual(viewingChat({...state,reply:{key:'other'} as typeof state.reply},true),{...chat,session:'side'})
  assert.equal(viewingChat({...state,threads:{}},true),undefined)
})
