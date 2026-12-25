import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clawSession } from '../electron/claw/rowActions'
import { Page, type ClawWire, type HostOps } from '../electron/claw/page'
import type { Data } from '../electron/claw/fields'
import type { ClawSessionRequest } from '../src/shared/clawSession'
import { sessionRow } from '../electron/openClawChat'
import { reviewStamp } from '../src/shared/sessionReview'
import { allowsRead } from '../src/shared/readOnly'
import { openClawOperations } from '../electron/openClawAccount'

const sid = 'agent:otto:beds'
function bench(
  options: {
    admin?: boolean
    writable?: boolean
    approve?: () => Promise<void>
    methods?: Record<string, (p: Data) => Data>
  } = {},
) {
  const session: Data = {
    key: sid,
    agentId: 'otto',
    label: 'Beds',
    sessionId: 'beds-1',
    updatedAt: 1000,
    messageCount: 3,
  }
  const calls: { method: string; params: Data }[] = []
  const changes: string[][] = []
  let approvals = 0
  const methods: Record<string, (p: Data) => Data> = {
    'sessions.list': () => ({ sessions: [session, { key: 'agent:otto:main', agentId: 'otto' }] }),
    'sessions.groups.list': () => ({ groups: [{ id: 'g1', name: 'Garden' }] }),
    'sessions.groups.defaults': () => ({
      defaults: [{ name: 'Garden', cwd: '/Users/me/garden', worktree: true }],
    }),
    'sessions.patch': ({ key }) => ({ key }),
    'sessions.create': () => ({ key: 'agent:otto:made' }),
    'sessions.compact': () => ({ compacted: false, reason: 'Nothing to compact.' }),
    'sessions.reset': () => ({ ok: true }),
    'sessions.delete': () => ({ deleted: true }),
    ...options.methods,
  }
  const wire = {
    epoch: 'one',
    session: 'agent:otto:main',
    valid: () => true,
    supports: (method: string) => Object.hasOwn(methods, method),
    allows: (grant: string) => options.admin !== false || grant !== 'admin',
    request: async (method: string, params: Data) => {
      calls.push({ method, params })
      return methods[method](params)
    },
    changedSession: (key: string, action: string) => changes.push([key, action]),
  } as unknown as ClawWire
  const host = {
    approve: async () => {
      approvals++
      await options.approve?.()
    },
  } as unknown as HostOps
  const run = (q: unknown) =>
    clawSession(
      new Page('otto', wire, host, () => options.writable !== false),
      q as ClawSessionRequest,
      (row) => sessionRow(row, false),
    )
  return {
    run,
    session,
    changes,
    act: (q: Record<string, unknown>) => run({ profile: 'otto', sid, ...q }),
    listed: () => reviewStamp(sessionRow(session, false)),
    sent: (method: string) => calls.filter((c) => c.method === method).map((c) => c.params),
    approvals: () => approvals,
  }
}

test('Info lists the groups and only the actions this sign-in may use', async () => {
  const full = (await bench().run({ action: 'info', profile: 'otto' })).info!
  assert.deepEqual(full.groups, [{ id: 'g1', name: 'Garden' }])
  assert.ok(Object.values(full.can).every(Boolean))
  const limited = (await bench({ admin: false }).run({ action: 'info', profile: 'otto' })).info!.can
  assert.deepEqual(
    [limited.snooze, limited.compact, limited.reset, limited.delete],
    [true, false, false, false],
  )
  const watching = (await bench({ writable: false }).run({ action: 'info', profile: 'otto' })).info!.can
  assert.ok(Object.values(watching).every((on) => !on))
})
test('Snooze, wake and groups patch the reviewed session', async () => {
  const b = bench()
  const until = Date.now() + 3600000
  await b.act({ action: 'snooze', until })
  assert.deepEqual(b.sent('sessions.patch')[0], {
    key: sid,
    agentId: 'otto',
    expectedSessionId: 'beds-1',
    snoozedUntil: until,
  })
  b.session.snoozedUntil = until
  await b.act({ action: 'snooze', until: null })
  assert.equal(b.sent('sessions.patch')[1].snoozedUntil, null)
  await b.act({ action: 'group', group: 'g1' })
  assert.equal(b.sent('sessions.patch')[2].category, 'g1')
  b.session.category = 'g1'
  await b.act({ action: 'group', group: null })
  assert.equal(b.sent('sessions.patch')[3].category, null)
  assert.equal(b.approvals(), 0)
})
test('A chat whose group is gone can still be moved or taken out', async () => {
  const b = bench()
  b.session.category = 'Greenhouse'
  await b.act({ action: 'group', group: 'g1' })
  assert.equal(b.sent('sessions.patch')[0].category, 'g1')
  await b.act({ action: 'group', group: null })
  assert.equal(b.sent('sessions.patch')[1].category, null)
  const none = bench({ methods: { 'sessions.groups.list': () => ({ groups: [] }) } })
  none.session.category = 'Greenhouse'
  await none.act({ action: 'group', group: null })
  assert.equal(none.sent('sessions.patch')[0].category, null)
})
test('Groups that could not be read are marked, and no groups still offers the group menu', async () => {
  const broken = bench({
    methods: {
      'sessions.groups.list': () => {
        throw Error('Offline')
      },
    },
  })
  const failed = (await broken.run({ action: 'info', profile: 'otto' })).info!
  assert.deepEqual([failed.partial, failed.can.move, failed.can.snooze], [true, true, true])
  const empty = (
    await bench({ methods: { 'sessions.groups.list': () => ({ groups: [] }) } }).run({
      action: 'info',
      profile: 'otto',
    })
  ).info!
  assert.deepEqual([empty.partial, empty.can.move, empty.groups], [undefined, true, []])
})
test('A fork and a new chat in a group answer with the new chat', async () => {
  const b = bench()
  assert.equal((await b.act({ action: 'fork' })).sid, 'agent:otto:made')
  assert.equal(b.sent('sessions.create')[0].parentSessionKey, sid)
  assert.equal((await b.run({ action: 'create', profile: 'otto', group: 'g1' })).sid, 'agent:otto:made')
  assert.deepEqual(b.sent('sessions.create')[1], {
    agentId: 'otto',
    category: 'Garden',
    cwd: '/Users/me/garden',
    worktree: true,
  })
  await assert.rejects(b.run({ action: 'create', profile: 'otto', group: 'other' }), /Refresh Sessions/)
})
test('Compact, reset and delete ask for approval, and a refusal changes nothing', async () => {
  const b = bench()
  assert.match((await b.act({ action: 'compact', listed: b.listed() })).notice!, /Nothing to compact/)
  await b.act({ action: 'reset', listed: b.listed() })
  await b.act({ action: 'delete', listed: b.listed() })
  assert.equal(b.approvals(), 3)
  assert.deepEqual(b.changes.at(-1), [sid, 'delete'])
  const refused = bench({
    approve: async () => {
      throw Error('Device approval cancelled.')
    },
  })
  await assert.rejects(refused.act({ action: 'delete' }), /cancelled/)
  assert.deepEqual(refused.sent('sessions.delete'), [])
})
test('A chat that moved on since the list was read is not removed', async () => {
  const b = bench()
  const listed = b.listed()
  b.session.messageCount = 4
  await assert.rejects(b.act({ action: 'delete', listed }), /changed/)
  assert.equal(b.approvals(), 0)
})
test('Bad input from the window never reaches the gateway', async () => {
  const b = bench()
  for (const q of [
    { action: 'delete', sid: 'agent:wren:beds' },
    { action: 'delete', sid: 7 },
    { action: 'snooze', until: Date.now() - 1 },
    { action: 'snooze', until: '99999999999999' },
    { action: 'snooze', until: Date.now() + 10 * 366 * 86400000 },
    { action: 'group', group: 'missing' },
    { action: 'wipe' },
    { action: 'delete', sid: 'agent:otto:main' },
    { action: 'snooze', sid: 'agent:otto:main', until: Date.now() + 3600000 },
  ])
    await assert.rejects(b.act(q))
  for (const method of ['sessions.patch', 'sessions.delete', 'sessions.create'])
    assert.deepEqual(b.sent(method), [])
})
test('Only reading is allowed on a read-only gateway', () => {
  assert.ok(openClawOperations.has('clawSession'))
  for (const action of ['info', 'room']) assert.equal(allowsRead('clawSession', { action }), true)
  for (const action of ['create', 'snooze', 'group', 'fork', 'compact', 'reset', 'delete'])
    assert.equal(allowsRead('clawSession', { action }), false)
})

test('Room says how full a chat is, and stays quiet when the gateway does not know', async () => {
  const b = bench()
  assert.deepEqual(await b.act({ action: 'room' }), {})
  Object.assign(b.session, { totalTokens: 50_000, contextTokens: 200_000, totalTokensFresh: false })
  const { room } = await b.act({ action: 'room' })
  assert.deepEqual([room?.used, room?.limit, room?.about, room?.row.session_id], [50_000, 200_000, true, sid])
  await assert.rejects(b.act({ action: 'room', sid: 'agent:ivy:beds' }))
  assert.equal(b.approvals(), 0)
})
