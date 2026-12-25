import { assertPrivate } from './support/platform'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isNousAuthorization, NousLogin } from '../electron/nousLogin'
import { openClawOperations } from '../electron/openClawAccount'
import { SignInUpdates } from '../electron/signInUpdate'
import { allowsRead } from '../src/shared/readOnly'

test('a Nous sign-in stops using the browser’s login the way it does on iPhone', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hq-nous-login-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'nested', 'nous-login')
  const open = () => new NousLogin(path)
  const login = open()
  assert.equal(login.separate, false)
  login.finished()
  assert.equal(existsSync(path), false)
  // After Sign Out: fresh until one sign-in finishes, also after a restart.
  login.signedOut()
  assertPrivate(path)
  assert.equal(open().separate, true)
  const next = open()
  next.finished()
  assert.equal(open().separate, false)
  // Another account was picked: the browser would return to its own one, so HQ stays separate.
  next.choose(true)
  next.signedOut()
  next.finished()
  next.finished()
  assert.equal(open().separate, true)
  next.choose(false)
  assert.equal(open().separate, false)
})

test('only a Nous authorization uses the fresh window', () => {
  const page = (provider: string) =>
    'https://studio.example.com/team/auth/native/authorize?provider=' + provider
  assert(isNousAuthorization(page('nous')))
  assert(!isNousAuthorization(page('office')))
  assert(!isNousAuthorization('https://studio.example.com/?provider=nous'))
  assert(!isNousAuthorization('nonsense'))
})

const studio = 'studio-account'
function updates(locked = false) {
  const seen: string[] = []
  const state = { release: '2026.9.20', running: true, restarting: false }
  const pages: Record<string, () => unknown> = {
    'GET /api/status': () => ({ release_date: state.release, can_update_hermes: true }),
    'GET /api/hermes/update/check?force=true': () => ({
      update_available: true,
      can_apply: true,
      current_version: '1.0',
      source_version: '1.1',
    }),
    'GET /api/hermes/update/active-work': () => ({ active_work: [], count: 0 }),
    'POST /api/hermes/update': () => ({ ok: true, name: 'hermes-update', pid: 41, action_id: 'update-0001' }),
    'GET /api/actions/hermes-update/status?lines=2000&action_id=update-0001': () => ({
      name: 'hermes-update',
      action_id: 'update-0001',
      pid: 41,
      running: state.running,
      exit_code: state.running ? null : 0,
      can_cancel: true,
      lines: [],
    }),
    'POST /api/hermes/update/cancel': () => ({ ok: true, cancelled: true }),
  }
  const desk = new SignInUpdates(() => locked)
  desk.add(studio, async (path, init) => {
    const key = (init?.method ?? 'GET') + ' ' + path
    seen.push(key)
    if (state.restarting) throw Error('offline')
    assert(pages[key], key)
    return Response.json(pages[key]())
  })
  return { desk, seen, state }
}

test('an older gateway is updated from the sign-in page and checked again', async () => {
  const { desk, seen, state } = updates()
  assert.deepEqual(await desk.run({ gateway: studio, action: 'release' }), {
    older: { date: '2026.9.20', canUpdate: true },
  })
  const { check } = await desk.run({ gateway: studio, action: 'check' })
  assert.equal(check?.target, '1.1')
  await assert.rejects(desk.run({ gateway: studio, action: 'start', review: 'other' }), /changed/)
  assert(!seen.includes('POST /api/hermes/update'))
  const { run } = await desk.run({ gateway: studio, action: 'start', review: JSON.stringify(check) })
  assert.equal(run?.actionId, 'update-0001')
  assert.equal((await desk.run({ gateway: studio, action: 'status', run })).status?.update?.canCancel, true)
  state.restarting = true
  await assert.rejects(desk.run({ gateway: studio, action: 'status', run }))
  state.restarting = state.running = false
  assert.equal((await desk.run({ gateway: studio, action: 'status', run })).status?.code, 0)
  state.release = '2026.9.21'
  assert.deepEqual(await desk.run({ gateway: studio, action: 'release' }), { older: null })
  state.running = true
  await desk.run({ gateway: studio, action: 'cancel', actionId: 'update-0001' })
  assert.equal(seen.at(-1), 'POST /api/hermes/update/cancel')
})

test('only a gateway signed in to here can be updated, and a read-only one never is', async () => {
  const { desk, seen } = updates(true)
  await assert.rejects(desk.run({ gateway: 'other', action: 'check' }), /Sign in/)
  const { check } = await desk.run({ gateway: studio, action: 'check' })
  await assert.rejects(
    desk.run({ gateway: studio, action: 'start', review: JSON.stringify(check) }),
    /Read-only/,
  )
  await assert.rejects(desk.run({ gateway: studio, action: 'cancel', actionId: 'update-0001' }), /Read-only/)
  await assert.rejects(desk.run({ gateway: studio, action: 'erase' } as never), /Read-only|valid/)
  assert(!seen.some((key) => key.startsWith('POST')))
  for (const op of ['signInUpdate', 'gatewaySignOut'] as const) {
    assert(allowsRead(op, {}))
    assert(openClawOperations.has(op))
  }
})
