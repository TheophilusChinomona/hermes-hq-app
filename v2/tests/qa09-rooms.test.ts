import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Outgoing } from '../src/shared/types'
import type { Hermes } from '../electron/gateway'
import { AppGroupDriver } from '../electron/groupDriver'
import {
  appRoom,
  digest,
  groupMeta,
  identity,
  renamed,
  roomRevision,
  type AppRoom,
  type Entry,
} from '../electron/groupMirror'
import { holdChanges, responders } from '../electron/groupPrompt'
import { GroupRepository, sessionKey, type RoomTurn, type SavedGroup } from '../electron/groupRepository'
import { RoomControls } from '../electron/roomControls'
import { roomBot, roomAuthor } from '../src/shared/identity'
import { roomDescriptor } from '../electron/groupMirror'
import { AppGroups } from '../electron/appGroups'
import { groupDecision, roomHandles, roomMemberIds, roomPause } from '../src/shared/rooms'
import type { CanonicalProfileRow, RoomEvent } from '../vendor/hermes/gateway-contract.generated'

function studio() {
  return appRoom('Studio', [
    { name: 'jasper', handle: 'paper', title: 'Sky' },
    { name: 'atlas', handle: 'jasper', title: 'Sky' },
    { name: 'scout', handle: 'guide', title: 'North Star' },
  ])
}
const entry = (text: string): Entry => ({ text, at: 1, from: { kind: 'user', name: 'You' } })
function targets(room: AppRoom, text: string) {
  room.log = [entry(text)]
  return responders(room, 'legacy', 0).map((s) => s.name)
}

test('room handles take priority over profile names and unresolved addresses never fan out', () => {
  const room = studio()
  assert.deepEqual(targets(room, '@Jasper. Please review.'), ['atlas'])
  assert.deepEqual(targets(room, '@Sky please review.'), [])
  assert.deepEqual(targets(room, '@departed please review.'), [])
  assert.deepEqual(targets(room, '@paper and @guide'), ['jasper', 'scout'])
  assert.deepEqual(targets(room, '@north-star'), ['scout'])
  assert.deepEqual(targets(room, '@everyone review'), ['jasper', 'atlas', 'scout'])
  assert.deepEqual(targets(room, 'Please review'), ['jasper', 'atlas', 'scout'])
  assert.deepEqual(targets(room, '@paper ask team@guide about this'), ['jasper'])
  assert.deepEqual(targets(room, '@paper read `@all` and “@guide”'), ['jasper'])
  assert.deepEqual(targets(room, '> @everyone old message\n@paper review'), ['jasper'])
})

test('reordering, replacements and reserved mentions never reassign a previous room handle', () => {
  const before = { jasper: 'atlas', retired: 'hermes', atlas: 'oak' }
  assert.deepEqual(roomHandles(['default', 'atlas', 'jasper', 'all', 'everyone', 'user'], before), {
    default: 'hermes-2',
    jasper: 'atlas',
    atlas: 'oak',
    all: 'all-2',
    everyone: 'everyone-2',
    user: 'user-2',
  })
  assert.equal(roomHandles(['atlas'], { jasper: 'ATLAS' }).atlas, 'atlas-2')
  assert.deepEqual(roomMemberIds(['atlas', 'jasper'], { jasper: 'atlas', removed: 'atlas-2' }), {
    jasper: 'atlas',
    atlas: 'atlas-3',
  })
})

test('a removed profile stays in group history but stale cached membership cannot start a turn or update the roster', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'qa09-room-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  }
  const members = [{ name: 'jasper' }, { name: 'atlas' }]
  const log = [{ at: 100, text: 'Archived sketch', from: { name: 'atlas', kind: 'member' } }]
  const rows: CanonicalProfileRow[] = ['default', 'jasper', 'atlas'].map((name) => ({
    name,
    path: '/fixture/' + name,
    ui_meta_revisions: { [groupMeta]: 3 },
    ui_meta: name === 'default' ? { [groupMeta]: { version: 2, rooms: { Studio: { members, log } } } } : {},
  }))
  const unexpected: string[] = []
  const client = {
    request: async (method: string) => {
      if (method === 'profiles.list') return { profiles: structuredClone(rows) }
      unexpected.push(method)
      throw Error('Unexpected ' + method)
    },
  }
  const hermes = {
    client: () => client,
    profiles: { rows: new Map(rows.map((r) => [r.name, structuredClone(r)])) },
  } as unknown as Hermes
  const repo = new GroupRepository(
    hermes,
    root,
    cipher,
    (profile) => 'studio/' + profile,
    () => true,
  )
  const driver = new AppGroupDriver(repo, hermes, () => {})
  t.after(() => driver.close())
  const [room] = await repo.pull()
  const message: Outgoing = {
    id: 'ask',
    sid: room.id,
    profile: 'room:' + room.id,
    text: '@atlas Review',
    files: [],
  }
  const gone = rows.pop()!
  await assert.rejects(driver.send(message), /available/)
  assert.equal(repo.room(room.id).log[0].text, 'Archived sketch')
  assert.deepEqual(repo.saved(room.id).pending, [])
  await assert.rejects(
    repo.change({
      id: room.id,
      expected: roomRevision(room),
      modify: (r) => ({ ...r, members: [...r.members, { name: 'default' }] }),
    }),
    /available|changed/,
  )
  rows.push({ ...gone, path: '/replacement/atlas' })
  await assert.rejects(driver.send(message), /available/)
  assert.deepEqual(unexpected, [])
  repo.saved(room.id).holds = ['jasper', 'atlas']
  members.pop()
  await repo.pull()
  assert.deepEqual(repo.saved(room.id).holds, ['jasper'])
  assert.equal(repo.room(room.id).log[0].text, 'Archived sketch')
})

test('quoted mentions and email addresses cannot pause or release a member', () => {
  const room = studio()
  for (const text of ['> @paper stop', '“@paper resume”', '`@paper`', 'team@paper', '@Sky stop']) {
    assert.deepEqual(holdChanges(['jasper'], room, text), ['jasper'], text)
    assert.deepEqual(holdChanges([], room, text), [], text)
  }
  assert.deepEqual(holdChanges([], room, '@paper pause'), ['jasper'])
  assert.deepEqual(holdChanges(['jasper', 'atlas'], room, '@paper resume'), ['atlas'])
  assert.deepEqual(holdChanges(['jasper', 'atlas'], room, '@all resume'), [])
})

function running(interruptResult: Record<string, unknown> = { ok: true }) {
  const room = studio()
  const turn: RoomTurn = {
    id: 'review',
    session: 'hidden',
    owner: 'studio/jasper',
    author: 'jasper',
    start: 1,
    before: 0,
    last: 'note',
    thread: 'chapter',
    signature: digest('review note'),
    members: identity(room),
    generation: 3,
  }
  const state: SavedGroup = { waiting: turn, sessions: {}, holds: [], activity: [], pending: [], log: [] }
  const store = {
    saved: () => state,
    guard: () => {},
    account: (profile: string) => 'studio/' + profile,
    save: () => {},
    activity: () => {},
    room: () => room,
    fresh: async () => room,
    available: () => true,
  } as unknown as GroupRepository
  const calls: unknown[] = []
  const snapshot = {
    running: true,
    execution_generation: 3,
    messages: [{ role: 'user', text: 'review note' }],
  }
  const client = {
    request: async (method: string, params: unknown) => {
      calls.push([method, params])
      return interruptResult
    },
  }
  const hermes = {
    groupSnapshot: async (profile: string, sid: string) => {
      assert.equal(profile, 'jasper')
      assert.equal(sid, 'hidden')
      return snapshot
    },
    client: (profile: string) => {
      assert.equal(profile, 'jasper')
      return client
    },
  } as unknown as Hermes
  return { driver: new AppGroupDriver(store, hermes, () => {}), state, turn, snapshot, calls, room, store }
}

test('Stop while the group log is being saved preserves the accepted message without starting a late round', async () => {
  const { driver, state, room, store, calls } = running()
  state.waiting = undefined
  let publish!: () => void
  const writing = new Promise<void>((started) => {
    store.append = (_id, _identity, message) =>
      new Promise<AppRoom>((finish) => {
        publish = () => {
          room.log.push(message)
          finish(room)
        }
        started()
      })
  })
  const sending = driver.send({
    profile: 'room:' + room.id,
    sid: room.id,
    id: 'sample',
    text: '@paper Review',
    files: [],
  })
  await writing
  await driver.stop(room.id)
  publish()
  const result = await sending
  driver.close()
  assert.equal(result.accepted, true)
  assert.equal(result.driver_started, false)
  assert.equal(room.log.at(-1)?.id, 'sample')
  assert.deepEqual(state.pending, [])
  assert.deepEqual(calls, [])
})

function waitingForMember() {
  const context = running()
  const { state, turn } = context
  state.sessions[sessionKey(turn.thread, turn.author)] = { sid: turn.session, owner: turn.owner }
  state.pending.push({
    thread: turn.thread,
    entry: turn.last,
    members: turn.members,
    round: 0,
    queue: [],
    spoke: 0,
    posted: 0,
    failed: [],
    took: 0,
  })
  return context
}

test('reopening a turn for a deleted member releases the room without touching a new connection', async () => {
  const { driver, state, room, store, calls } = waitingForMember()
  store.available = () => false
  store.account = () => {
    throw Error('No account for the deleted Bot')
  }
  driver.wake(room.id)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(driver.busy, false)
  assert.equal(state.waiting, undefined)
  assert.deepEqual(state.pending, [])
  assert.deepEqual(calls, [])
  assert.match(state.error ?? '', /verified/)
})

test('an approval in a reused session never reaches the group after its original receipt was lost', async () => {
  const { driver, state, room, turn, snapshot } = waitingForMember()
  delete turn.generation
  snapshot.messages = [{ role: 'user', text: 'a different request' }]
  Object.assign(snapshot, {
    questions: [{ id: 'other', type: 'approval', title: 'Private request', choices: ['once'] }],
  })
  driver.wake(room.id)
  await new Promise<void>((resolve) => setImmediate(resolve))
  const exposed = driver.current(room.id)
  driver.close()
  assert.deepEqual(exposed, [])
  assert.equal(state.waiting, undefined)
  assert.equal(state.pending.length, 0)
  assert.match(state.error ?? '', /verified/)
})

test('two concurrent stops interrupt the same hidden session and generation at most once', async () => {
  const { driver, state, calls } = running()
  await Promise.all([driver.stop('studio'), driver.stop('studio')])
  assert.deepEqual(calls, [
    ['session.interrupt', { session_id: 'hidden', execution_generation: 3, hold_queue: true }],
  ])
  assert.equal(state.waiting, undefined)
  assert.deepEqual(state.pending, [])
})

test('group Stop reports a temporary queue pause without leaking the hidden member response or resending', async () => {
  for (const hold_stored of [false, true, undefined]) {
    const { driver, calls } = running({ hold_stored, ref: { session_id: 'hidden' } })
    const result = await Promise.all([driver.stop('studio'), driver.stop('studio')])
    const expected = hold_stored === false ? { cancelled: 1, hold_stored: false } : { cancelled: 1 }
    assert.deepEqual(result, [expected, expected])
    assert.deepEqual(await driver.stop('studio'), { cancelled: 0 })
    assert.equal(calls.length, 1)
  }
})

test('a stopped turn without a receipt cannot interrupt a different prompt in the same member session', async () => {
  const { driver, turn, snapshot, calls } = running()
  delete turn.generation
  snapshot.messages = [
    { role: 'user', text: 'review note' },
    { role: 'user', text: 'a different request' },
  ]
  await driver.stop('studio')
  assert.deepEqual(calls, [])
  const moved = running()
  moved.snapshot.execution_generation++
  await moved.driver.stop('studio')
  assert.deepEqual(moved.calls, [])
  const match = running()
  delete match.turn.generation
  assert.equal((await match.driver.stop('studio')).cancelled, 1)
  assert.equal(match.calls.length, 1)
  const reused = running()
  reused.snapshot.messages.push({ role: 'user', text: 'a later submission' })
  await reused.driver.stop('studio')
  assert.deepEqual(reused.calls, [])
})

test('a changed member account and a closed driver cannot interrupt a replacement connection', async () => {
  const moved = running()
  moved.turn.owner = 'previous/jasper'
  await moved.driver.stop('studio')
  assert.equal(moved.state.waiting, undefined)
  assert.deepEqual(moved.calls, [])
  const closed = running()
  const stopped = closed.driver.stop('studio')
  closed.driver.close()
  await stopped
  assert.deepEqual(closed.calls, [])
})

test('a renamed legacy room accepts only its own original hidden title and thread', async () => {
  for (const title of [
    'Group: Studio · chapter',
    'Group: Another · chapter',
    'Group: Studio · elsewhere',
    'Studio',
  ]) {
    const room = renamed(studio(), 'Studio renamed')
    room.log = [{ ...entry('@paper check'), thread: 'chapter', id: 'review' }]
    const thread = 'chapter',
      owner = 'fixture/jasper',
      sid = 'hidden'
    const state: SavedGroup = {
      holds: [],
      activity: [],
      log: room.log,
      sessions: { [sessionKey(thread, 'jasper')]: { sid, owner } },
      pending: [
        {
          thread,
          entry: 'review',
          members: identity(room),
          round: 0,
          queue: ['jasper'],
          spoke: 0,
          posted: 0,
          failed: [],
          took: 0,
        },
      ],
    }
    const store = {
      saved: () => state,
      guard: () => {},
      account: () => owner,
      available: () => true,
      save: () => {},
      activity: () => {},
      fresh: async () => room,
    } as unknown as GroupRepository
    const messages: { role: string; text: string }[] = []
    const client = {
      request: async (method: string, params: { session_id: string; text: string }) => {
        assert.equal(method, 'prompt.submit')
        assert.equal(params.session_id, sid)
        messages.push({ role: 'user', text: params.text })
        return {
          status: 'started',
          ref: { profile_id: '/fixture/jasper', session_id: sid },
          execution_generation: 1,
        }
      },
    }
    const hermes = {
      groupSnapshot: async () => ({ info: { title }, questions: [], messages, execution_generation: 1 }),
      client: () => client,
    } as unknown as Hermes
    const driver = new AppGroupDriver(store, hermes, () => {})
    driver.wake(room.id)
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(driver.busy, false)
    assert.equal(messages.length, title === 'Group: Studio · chapter' ? 1 : 0, title)
    if (messages.length) {
      assert.match(messages[0].text, /Studio renamed/)
      assert.equal(state.error, undefined)
      assert.equal(state.waiting, undefined)
    }
  }
})

const bounded: RoomEvent = {
  room_id: 'studio',
  seq: 1,
  event_id: 'round',
  created_at: 1,
  actor: { kind: 'gateway', id: 'worker' },
  kind: 'room.activity',
  payload: { status: 'bounded', discussion_event_id: 'chapter' },
}
const stop: RoomEvent = { ...bounded, seq: 2, event_id: 'stop', kind: 'room.stop_requested', payload: {} }
function hosted() {
  const action = {
    kind: 'approval',
    member_id: 'j',
    task_id: 'task',
    request_id: 'ask',
    execution_generation: 3,
    run_id: 'run-a',
    session_id: 'session-a',
    approval: { command: 'Read sample', choices: ['once', 'deny'] },
  }
  const room = {
    room_id: 'studio',
    name: 'Studio',
    revision: 6,
    latest_seq: 2,
    members: [{ member_id: 'j', profile: 'jasper', target: { kind: 'local', profile: 'jasper' } }],
  }
  const driver = {
    working: false,
    blocked: false,
    routing_modes: ['everyone', 'lead'],
    pending_actions: [action],
    bounded_discussion_event_id: 'chapter',
  }
  const events = [bounded, stop]
  const writes: string[] = []
  const client = {
    request: async (method: string) => {
      if (method === 'groups.state') return { room, driver_status: driver }
      if (method === 'groups.capabilities')
        return {
          methods: ['groups.approve', 'groups.continue', 'groups.disband', 'groups.context'],
          seatable_profiles: ['jasper'],
        }
      if (method === 'groups.log') return { events }
      if (method === 'config.get') return { value: 'manual' }
      writes.push(method)
      return { approved: true, continued: true }
    },
  }
  return {
    svc: new RoomControls({ client: () => client } as unknown as Hermes),
    action,
    room,
    driver,
    events,
    writes,
  }
}

test('the pending approval must still belong to the reviewed run and member session', async () => {
  for (const key of ['run_id', 'session_id'] as const) {
    const { svc, action, writes } = hosted()
    const review = groupDecision(action)!
    action[key] = 'replacement'
    await assert.rejects(svc.perform({ action: 'respond', id: 'studio', choice: 'once', review }), /changed/)
    assert.deepEqual(writes, [])
  }
})

test('ambiguous member IDs and a mismatched local profile cannot authorize a Bot-wide change', async () => {
  const { svc, room, action, writes } = hosted()
  room.members.push({ member_id: 'j', profile: 'atlas', target: { kind: 'local', profile: 'atlas' } })
  await assert.rejects(
    svc.perform({ action: 'respond', id: 'studio', choice: 'once', review: groupDecision(action)! }),
    /changed/,
  )
  room.members.pop()
  room.members[0].target.profile = 'atlas'
  await assert.rejects(
    svc.perform({
      action: 'policy',
      id: 'studio',
      member: 'j',
      profile: 'jasper',
      value: 'off',
      expected: 'manual',
    }),
    /changed/,
  )
  assert.deepEqual(writes, [])
})

test('a retained seat for a deleted local Bot cannot become a new lead', async () => {
  const { svc, room, writes } = hosted()
  room.members.push({ member_id: 'old', profile: 'retired', target: { kind: 'local', profile: 'retired' } })
  const before = { purpose: '', notes: '', routing: 'everyone' } as const
  await assert.rejects(
    svc.perform({
      action: 'context',
      id: 'studio',
      revision: room.revision,
      before,
      context: { ...before, routing: 'lead', lead_member_id: 'old' },
    }),
    /changed|available/,
  )
  assert.deepEqual(writes, [])
})

test('a stale pause cannot resume after Stop, while blocked or with an approval outstanding', async () => {
  const { svc, driver, events, writes } = hosted()
  const resume = () => svc.perform({ action: 'continue', id: 'studio', discussion: 'chapter' })
  await assert.rejects(resume(), /changed/)
  driver.pending_actions = []
  assert.equal(roomPause(events, driver), undefined)
  await assert.rejects(resume(), /changed/)
  events.pop()
  driver.blocked = true
  await assert.rejects(resume(), /changed/)
  assert.deepEqual(writes, [])
  driver.blocked = false
  driver.bounded_discussion_event_id = 'different'
  await assert.rejects(resume(), /changed/)
  driver.bounded_discussion_event_id = 'chapter'
  await resume()
  assert.deepEqual(writes, ['groups.continue'])
})

test('peer seats, stale seat assignments and absent members cannot inherit local Bot identity', () => {
  const room = roomDescriptor(studio())
  room.members = [
    { member_id: 'local', profile: 'jasper', handle: 'book' },
    { member_id: 'other', profile: 'jasper', handle: 'ash', display_name: 'Peer', target: { kind: 'peer' } },
    { member_id: 'changed', profile: 'atlas', target: { kind: 'local', profile: 'scout' } },
  ]
  const bot = roomBot(room)
  assert.deepEqual(bot.members, ['jasper', 'linked:other', 'linked:changed'])
  assert.equal(bot.localRoom, false)
  assert.equal(bot.handles?.jasper, 'book')
  assert.equal(bot.memberIds?.jasper, 'local')
  const actor = { kind: 'member', id: 'local', profile: 'jasper' }
  assert.equal(roomAuthor(bot, actor).profile, 'jasper')
  for (const change of [{ id: 'other' }, { id: 'absent' }, { connection_id: 'p' }, { profile: 'atlas' }]) {
    const author = roomAuthor(bot, { ...actor, ...change })
    assert.equal(author.profile, undefined)
    assert.notEqual(author.id, 'jasper')
  }
  assert.equal(roomAuthor(bot, { ...actor, id: 'other' }).name, 'Peer')
})

test('the final Bot guard checks every hosted page and saved work in local groups without waking them', async () => {
  const local = studio()
  const room = { ...roomDescriptor(local), room_id: 'hosted', name: 'Roster on page two' }
  const other = { ...room, room_id: 'peer', members: [{ profile: 'jasper', target: { kind: 'peer' } }] }
  const offsets: number[] = []
  let blocked = true,
    repeat = false
  const hermes = {
    rpc: async (_: string, method: string, params: { offset?: number; room_id?: string }) => {
      if (method === 'groups.list') {
        offsets.push(params.offset ?? 0)
        return params.offset
          ? { rooms: [room], next_offset: repeat ? 1 : null }
          : { rooms: [other], next_offset: 1 }
      }
      assert.equal(method, 'groups.state')
      assert.equal(params.room_id, room.room_id)
      return { room, driver_status: { blocked } }
    },
  }
  const saved = { pending: [] as string[] }
  const groups: AppGroups = Object.assign(Object.create(AppGroups.prototype), {
    hermes,
    hosted: new Set<string>(),
    driver: { busy: false },
    repo: { pull: async () => [local], saved: () => saved },
  })
  await assert.rejects(groups.assertMemberIdle('jasper', false), /Roster on page two/)
  assert.deepEqual(offsets, [0, 1])
  blocked = false
  await assert.rejects(groups.assertMemberIdle('jasper', true), /Mac-only groups/)
  await groups.assertMemberIdle('jasper', false)
  saved.pending.push('round')
  await assert.rejects(groups.assertMemberIdle('jasper', false), /Studio/)
  repeat = true
  await assert.rejects(groups.assertMemberIdle('jasper', false))
})
