import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { agentOperations } from '../electron/agent'
import { localSource } from '../electron/connection'
import { Profiles } from '../electron/profiles'

const available = { skip: !localSource() }
async function fixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-kanban-race-')))
  const keys = [
    'HERMES_HOME',
    'HERMES_KANBAN_HOME',
    'HERMES_KANBAN_DB',
    'HERMES_KANBAN_ATTACHMENTS_ROOT',
    'HERMES_KANBAN_BOARD',
  ]
  const initial = keys.map((k) => process.env[k])
  for (const key of keys) delete process.env[key]
  process.env.HERMES_HOME = process.env.HERMES_KANBAN_HOME = home
  const profiles = new Profiles(() => {
    throw Error('Unexpected live connection')
  })
  for (const name of ['default', 'atlas']) {
    const path = name === 'default' ? home : join(home, 'profiles', name)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'config.yaml'), 'agent:\n  max_turns: 1\n')
    profiles.rows.set(name, { name, path })
  }
  const client = () => agentOperations(profiles)
  const base = { profile: 'default', board: 'default' }
  const ops = client()
  const create = { id: randomUUID(), title: 'Approve the book', body: '', assignee: 'atlas' }
  const first = await ops.agentBoard({ ...base, create })
  const scope = { ...base, id: first.tasks[0].id }
  const db = new DatabaseSync(join(home, 'kanban.db'))
  return {
    home,
    ops,
    client,
    base,
    scope,
    db,
    create,
    first,
    close: async () => {
      db.close()
      keys.forEach((key, i) => {
        if (initial[i] === undefined) delete process.env[key]
        else process.env[key] = initial[i]
      })
      await rm(home, { recursive: true, force: true })
    },
  }
}

test('independent clients cannot replace a changed task while waiting for SQLite', available, async (t) => {
  const { client, db, ops, scope, close } = await fixture()
  t.after(close)
  const { revision } = await ops.agentTask(scope)
  const change = { action: 'edit' as const, body: '', priority: 0, revision }
  db.exec('BEGIN IMMEDIATE')
  const attempts = Promise.allSettled(
    ['default', 'atlas'].map((profile) =>
      client().agentTask({ ...scope, profile, change: { ...change, title: 'From ' + profile } }),
    ),
  )
  await delay(600)
  db.exec('COMMIT')
  const results = await attempts
  const success = results.filter((result) => result.status === 'fulfilled')
  assert.equal(success.length, 1)
  assert.equal((await ops.agentTask(scope)).title, success[0].value.title)
  assert.match(String(results.find((result) => result.status === 'rejected')?.reason), /task changed/)
  // A separate SQLite writer that has not taken HQ's lock must also win.
  const before = await ops.agentTask(scope)
  db.exec('BEGIN IMMEDIATE')
  db.prepare('UPDATE tasks SET title=? WHERE id=?').run('Worker update', scope.id)
  const edit = assert.rejects(
    client().agentTask({
      ...scope,
      change: {
        ...change,
        revision: before.revision,
        title: 'Stale edit',
      },
    }),
    /task changed/,
  )
  await delay(700)
  db.exec('COMMIT')
  await edit
  assert.equal((await ops.agentTask(scope)).title, 'Worker update')
})

test(
  'creation retries include the request and the board instance, even when its slug is reused',
  available,
  async (t) => {
    const { client, ops, base, create, first, close } = await fixture()
    t.after(close)
    const retry = await client().agentBoard({ ...base, create })
    assert.deepEqual(retry.saved, { ...first.saved, replayed: true })
    for (const edit of [
      { title: 'Other' },
      { lane: 'ready' as const },
      { assignee: 'default' },
      { goalMode: true },
    ])
      await assert.rejects(ops.agentBoard({ ...base, create: { ...create, ...edit } }), /different card/)
    assert.equal((await ops.agentBoard(base)).tasks.length, 1)
    const newBoard = { slug: 'gallery', name: 'Gallery' }
    const original = await ops.agentBoard({ profile: 'default', newBoard })
    const where = { profile: 'atlas', board: 'gallery' }
    const draft = { id: randomUUID(), title: 'An old draft', body: '', instance: original.instance }
    const saved = await client().agentBoard({ ...where, create: { ...draft, title: 'Atlas work' } })
    assert.notEqual(saved.revision, original.revision)
    const remove = (revision: string) =>
      ops.agentBoard({ ...where, manage: { action: 'remove', confirm: 'gallery', revision } })
    await assert.rejects(remove(original.revision), /board changed/)
    const id = saved.tasks[0].id
    const task = await ops.agentTask({ ...where, id })
    await client().agentTask({
      ...where,
      id,
      change: { action: 'comment', revision: task.revision, text: 'Keep me' },
    })
    await assert.rejects(remove(saved.revision), /board changed/)
    await remove((await ops.agentBoard(where)).revision)
    const next = await ops.agentBoard({ profile: 'default', newBoard })
    assert.notEqual(next.instance, original.instance)
    await assert.rejects(ops.agentBoard({ ...where, create: draft }), /board was replaced/)
    assert.equal((await ops.agentBoard(where)).tasks.length, 0)
  },
)

test(
  '25 MB evidence survives retrieval and permanent deletion never follows a replaced path',
  available,
  async (t) => {
    const { db, home, ops, scope, close } = await fixture()
    t.after(close)
    let task = await ops.agentTask(scope)
    const attach = (name: string, data: Buffer) =>
      ops.agentTask({
        ...scope,
        change: {
          action: 'attach',
          revision: task.revision,
          name,
          data: data.toString('base64'),
        },
      })
    const cap = 25 * 1024 * 1024
    await assert.rejects(attach('too-large.bin', Buffer.alloc(cap + 1)), /25 MB/)
    const sample = Buffer.alloc(cap, 67)
    task = await attach('sample.bin', sample)
    const copy = await ops.agentCardEvidence({ ...scope, file: task.files[0].id })
    assert.ok(Buffer.from(copy.data, 'base64').equals(sample))
    task = await attach('left.txt', Buffer.from('Fixture'))
    task = await attach('other.txt', Buffer.from('Shared'))
    task = await ops.agentTask({
      ...scope,
      change: { action: 'complete', revision: task.revision, text: 'Done' },
    })
    task = await ops.agentTask({ ...scope, change: { action: 'archive', revision: task.revision } })
    const path = (name: string) =>
      db
        .prepare('SELECT stored_path FROM task_attachments WHERE task_id=? AND filename=?')
        .get(scope.id, name)?.stored_path as string
    const original = path('sample.bin'),
      replaced = path('left.txt'),
      shared = path('other.txt')
    const target = join(home, 'unrelated.txt')
    await writeFile(target, 'Untouched')
    const remove = () => ops.agentTask({ ...scope, change: { action: 'delete', revision: task.revision } })
    await unlink(replaced)
    await writeFile(replaced, 'Changed')
    await assert.rejects(remove(), /task changed/)
    assert.equal(await readFile(replaced, 'utf8'), 'Changed')
    task = await ops.agentTask(scope)
    await unlink(replaced)
    await symlink(target, replaced)
    await assert.rejects(remove(), /task changed/)
    await assert.rejects(
      ops.agentCardEvidence({ ...scope, file: task.files.find((f) => f.name === 'left.txt')!.id }),
      /not available/,
    )
    task = await ops.agentTask(scope)
    const peer = await ops.agentBoard({
      profile: 'default',
      board: 'default',
      create: { id: randomUUID(), title: 'Another card', body: '' },
    })
    db.prepare(
      'INSERT INTO task_attachments(task_id,filename,stored_path,size,created_at) VALUES(?,?,?,?,?)',
    ).run(peer.saved!.id, 'other.txt', shared, 6, 100)
    const result = await remove()
    assert.equal(result.status, 'deleted')
    assert.equal(result.filesLeft, true)
    assert.ok(!existsSync(original))
    assert.equal(await readFile(target, 'utf8'), 'Untouched')
    assert.equal(await readFile(shared, 'utf8'), 'Shared')
    assert.equal(db.prepare('SELECT id FROM task_attachments WHERE task_id=?').all(scope.id).length, 0)
    assert.equal(db.prepare('SELECT id FROM task_attachments WHERE task_id=?').all(peer.saved!.id).length, 1)
  },
)

test(
  'Undo cannot stop a dependent worker or restore a stage different from the archived one',
  available,
  async (t) => {
    const { ops, scope, base, db, close } = await fixture()
    t.after(close)
    const { saved } = await ops.agentBoard({
      ...base,
      create: { id: randomUUID(), title: 'Print', parents: [scope.id], body: '', lane: 'ready' },
    })
    const initial = await ops.agentTask(scope)
    assert.equal(initial.status, 'blocked')
    await assert.rejects(
      ops.agentTask({
        ...scope,
        change: { action: 'archive', from: 'done', revision: initial.revision },
      }),
      /dependencies/,
    )
    const archived = await ops.agentTask({
      ...scope,
      change: { action: 'archive', from: 'blocked', revision: initial.revision },
    })
    db.prepare("UPDATE tasks SET status='running',claim_lock='claimed' WHERE id=?").run(saved!.id)
    const undo = (lane: string) =>
      ops.agentTask({
        ...scope,
        change: { action: 'restore', lane, revision: archived.revision },
      })
    await assert.rejects(undo('ready'), /original stage/)
    await assert.rejects(undo('blocked'), /dependent workers/)
    assert.equal((await ops.agentTask(scope)).status, 'archived')
    assert.equal((await ops.agentTask({ ...base, id: saved!.id })).status, 'running')
    db.prepare("UPDATE tasks SET status='ready',claim_lock=NULL WHERE id=?").run(saved!.id)
    assert.equal((await undo('blocked')).status, 'blocked')
    assert.equal((await ops.agentTask({ ...base, id: saved!.id })).status, 'todo')
  },
)
