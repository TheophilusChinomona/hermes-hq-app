import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { taskOutbox, mergeTask } from '../electron/taskOutbox'
import { remoteTasks } from '../electron/remoteTasks'
import { normalizeTask, normalizeTaskList, serializeTaskFields } from '../src/shared/tasks'
import { repeatLabel } from '../src/shared/taskActions'

const profile = 'default'
const timezone = 'America/Chicago'
const task = normalizeTask({
  id: 't',
  rev: 3,
  title: 'Sketch',
  notes: 'first',
  steps: [
    { id: '1', title: 'Draw' },
    { id: '2', title: 'Show' },
  ],
})
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
}

test('custom intervals require a capability and keep source, local wall clock and revision', async () => {
  assert.equal(normalizeTaskList({ tasks: [], custom_repeat: 'yes' }).customRepeat, false)
  for (const rule of [
    'after:0:weeks',
    'every:1:hours',
    'every:-2:days',
    'after:two:months',
    'after:3:weeks:bad',
  ])
    assert.throws(() => serializeTaskFields({ repeat: rule }))
  assert.equal(repeatLabel('after:1:weeks'), '1 week after completion')
  assert.equal(repeatLabel('every:2:days'), 'Every 2 days')
  const due = '2027-03-14T09:00:00-05:00'
  let supported = false
  const bodies: unknown[] = []
  const { ops } = remoteTasks(
    async (q) => {
      if (q.method === 'GET')
        return {
          tasks: [{ ...task, source: { kind: 'chat', profile: 'luna' }, repeat: 'weekly' }],
          custom_repeat: supported,
        }
      bodies.push(q.body)
      return task
    },
    { known: () => true },
    () => profile,
  )
  const create = { profile, timezone, fields: { title: 'Review', repeat: 'after:2:weeks', due } }
  await assert.rejects(ops.taskCreate(create), /Update HQ/)
  supported = true
  await ops.taskCreate(create)
  await ops.taskUpdate({ profile, timezone, id: 't', rev: 3, fields: { due } })
  assert.deepEqual(bodies, [
    {
      ...create.fields,
      source: { kind: 'app', hq_recurrence: { due, repeat: 'after:2:weeks', zone: timezone, rev: 1 } },
    },
    {
      due,
      rev: 3,
      source: {
        kind: 'chat',
        profile: 'luna',
        hq_recurrence: { due, repeat: 'weekly', zone: timezone, rev: 4 },
      },
    },
  ])
})

test('three-way merges preserve independent steps and reject overlapping edits and rolled completions', () => {
  const [first, second] = task.steps!
  const a = { ...first, done: true },
    b = { ...second, title: 'Review' }
  assert.deepEqual(mergeTask(task, { ...task, rev: 4, steps: [first, b] }, { steps: [a, second] }), {
    steps: [a, b],
  })
  assert.equal(mergeTask(task, { ...task, rev: 4, steps: [first, b] }, { steps: [first] }), undefined)
  assert.equal(mergeTask(task, { ...task, rev: 4, title: 'Other' }, { title: 'Mine' }), undefined)
  assert.equal(mergeTask(task, { ...task, rev: 4, due: '2027-03-14' }, { status: 'done' }), undefined)
})

test('409 retries once with the new revision and only independent fields', async () => {
  let current = task
  const ops = remoteTasks(
    async (q) => {
      if (q.method === 'GET') return { tasks: [current] }
      const patch = q.body as { rev: number; title: string }
      if (patch.rev !== current.rev) throw new GatewayHttpError(409)
      return { ...current, ...patch, rev: current.rev + 1 }
    },
    { known: () => true },
    () => profile,
  ).ops
  const outbox = taskOutbox(
    ops,
    () => profile,
    () => true,
  )
  await outbox.tasks({ profile })
  const request = { profile, id: 't', rev: 3, fields: { title: 'Mine' } }
  current = { ...task, rev: 4, notes: 'Theirs' }
  const updated = await outbox.taskUpdate(request)
  assert.deepEqual([updated.title, updated.notes, updated.rev], ['Mine', 'Theirs', 5])
  current = { ...task, rev: 4, title: 'Theirs' }
  await assert.rejects(outbox.taskUpdate(request), /changed in HQ/)
})

test('offline queue survives restart, scopes by owner, and never retries an uncertain create', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'task-outbox-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let online = true,
    owner = 'one',
    writable = true,
    posts = 0
  let current = task
  const ops = remoteTasks(
    async (q) => {
      if (!online) throw new GatewayHttpError(0)
      if (q.method === 'GET') return { tasks: [current] }
      if (q.method === 'POST') {
        posts++
        throw new GatewayHttpError(0)
      }
      current = { ...current, ...(q.body as object), rev: current.rev + 1 }
      return current
    },
    { known: () => true },
    () => owner,
  ).ops
  const open = () =>
    taskOutbox(
      ops,
      () => owner,
      () => writable,
      { root, cipher },
    )
  let box = open()
  await box.tasks({ profile })
  online = false
  assert.equal((await box.taskUpdate({ profile, id: 't', rev: 3, fields: { title: 'Saved' } })).queued, true)
  assert.equal((await box.taskCreate({ profile, fields: { title: 'New' } })).queued, true)
  box = open()
  assert.equal((await box.tasks({ profile })).pendingEdits?.length, 2)
  owner = 'two'
  await assert.rejects(box.tasks({ profile }), GatewayHttpError)
  owner = 'one'
  current = { ...current, notes: 'From phone', rev: 4 }
  online = true
  writable = false
  await box.reconnect()
  assert.equal(current.title, 'Sketch')
  writable = true
  await box.reconnect()
  const list = await open().tasks({ profile })
  assert.equal(current.title, 'Saved')
  assert.equal(current.notes, 'From phone')
  assert.equal(list.pendingEdits?.[0].blocked, true)
  assert.equal(posts, 1)
  // Undo finds a task made offline by the id its row shows.
  assert.ok(list.pendingEdits![0].id)
  await box.discardTaskEdit({ key: list.pendingEdits![0].key })
  assert.deepEqual((await open().tasks({ profile })).pendingEdits, [])
})

test('rejected renewal removes offline rows without losing pending work or replaying it', async t => {
  const { GatewayConfigurationError } = await import('../vendor/hermes/node/gateway-client')
  const { gatewayHttp } = await import('../electron/gatewayHttp')
  const root = mkdtempSync(join(tmpdir(), 'task-retirement-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let state = 'online', writes = 0
  const client = {}
  const http = gatewayHttp({ client: () => client } as never, async (_, init) => {
    if (init?.method !== 'GET') writes++
    if (state === 'denied') throw new GatewayConfigurationError('Sign in again.')
    if (state === 'offline') throw new GatewayHttpError(0)
    return Response.json({ rev: 1, tasks: [task] })
  })
  const owner = () => 'archive'
  const open = () => {
    let access = true
    const { ops } = remoteTasks(http, { known: () => true }, owner, undefined, available => {
      if (!available) void box.forgetTaskList()
      access = available
    })
    const box = taskOutbox(ops, owner, () => true, { root, cipher }, () => access)
    return box
  }
  const box = open()
  await box.tasks({ profile })
  state = 'offline'
  await box.taskCreate({ profile, fields: { title: 'Review proof' } })
  assert.equal((await box.tasks({ profile })).pendingEdits?.length, 1)
  state = 'denied'
  await assert.rejects(box.tasks({ profile }), /unavailable/)
  await assert.rejects(box.tasks({ profile }), /unavailable/)
  state = 'offline'
  await assert.rejects(open().tasks({ profile }), GatewayHttpError)
  state = 'online'
  const list = await taskOutbox({ ...remoteTasks(http, { known: () => true }, owner).ops },
    owner, () => false, { root, cipher }).tasks({ profile })
  assert.equal(list.pendingEdits?.[0].title, 'Review proof')
  assert.equal(writes, 0)
})
