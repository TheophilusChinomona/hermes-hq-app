import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agentOperations, documentStore } from '../electron/agent'
import { Profiles } from '../electron/profiles'
import { taskDocuments, type StoreDocument } from '../electron/taskDocuments'
import { taskLink } from '../src/shared/tasks'
import { allowsRead } from '../src/shared/readOnly'
import { hasTasks, prepareTasks } from './support/tasks'

test('attachment links reject unsafe destinations and read-only mode permits only the viewer', () => {
  for (const bad of [
    'file:///private/example',
    'https://me@studio.example',
    'javascript:prompt(1)',
    'data:text/html,hi',
    'https://a.test\nx',
    'mailto:alex@example.org?subject=x%0d%0abcc:x',
  ])
    assert.equal(taskLink(bad), undefined)
  assert.equal(taskLink('studio.example/page'), 'https://studio.example/page')
  assert.equal(taskLink('tel:+15550100'), 'tel:+15550100')
  for (const action of ['file', 'link', 'detach', 'preview', 'other'])
    assert.equal(allowsRead('taskDocument', { action }), action === 'preview')
})

test(
  'the local add-on guards the revision through a file pick and removes only its own copy',
  { skip: !hasTasks },
  async (t) => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-task-document-')))
    const keys = ['HERMES_HOME', 'HERMES_HQ_PUSH_DATA_DIR']
    const saved = keys.map((k) => process.env[k])
    t.after(async () => {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k]
        else process.env[k] = saved[i]
      })
      await rm(home, { recursive: true, force: true })
    })
    process.env.HERMES_HOME = home
    process.env.HERMES_HQ_PUSH_DATA_DIR = join(home, 'plugin-data', 'hermes-hq-push')
    await prepareTasks(home, 'documents')
    const profiles = new Profiles(() => {
      throw Error('No connection')
    })
    const profile = 'default'
    profiles.rows.set(profile, { name: profile, path: home })
    const ops = agentOperations(profiles)
    const list = await ops.tasks({ profile })
    assert.equal(list.files, true)
    const task = list.tasks.find((row) => row.title === 'Review the studio notes')!
    assert.equal(task.chat?.session_id, 'jasper-main')
    assert.deepEqual(task.choices, ['Two samples', 'Five samples'])
    const id = task.id
    const file = join(home, 'print.txt')
    await writeFile(file, 'Test print')
    let path: string | undefined = file
    let ready = true
    let conflict = true
    const run = taskDocuments({
      available: () => ready,
      pick: async () => {
        if (conflict)
          await ops.taskUpdate({ profile, id, rev: task.rev, fields: { title: 'Changed elsewhere' } })
        return path
      },
      store: documentStore(profiles),
      files: {
        inspect: async () => {
          throw Error('Untrusted path')
        },
        inspectTile: async (file, _, root) => {
          assert.equal(root, join(home, 'plugin-data', 'hermes-hq-push', 'task-files', id))
          return { type: 'text', data: await readFile(file, 'utf8'), name: 'print.txt', size: 10 }
        },
      },
    })
    await assert.rejects(run({ profile, id, rev: task.rev, action: 'file' }), /changed in HQ/)
    const latest = (await ops.tasks({ profile })).tasks.find((row) => row.id === id)!
    const before = { profile, id, rev: latest.rev }
    conflict = false
    path = undefined
    assert.deepEqual(await run({ ...before, action: 'file' }), {})
    assert.equal(latest.made?.length, 1)
    path = file
    const fresh = (await run({ ...before, action: 'file' })).list!.tasks.find((row) => row.id === id)!
    const copy = fresh.made!.find((m) => m.kind === 'file')!
    assert.equal(copy.by, 'you')
    const ref = { profile, id, item: copy.id, rev: fresh.rev }
    const opened = await run({ ...ref, action: 'preview' })
    assert.equal(opened.preview?.data, 'Test print')
    await assert.rejects(run({ ...ref, rev: task.rev, action: 'detach' }), /changed in HQ/)
    assert.equal(existsSync(copy.ref), true)
    await run({ ...ref, action: 'detach' })
    assert.equal(existsSync(copy.ref), false)
    assert.equal(await readFile(file, 'utf8'), 'Test print')
    await assert.rejects(run({ ...ref, action: 'preview' }), /changed in HQ/)
    const current = (await ops.tasks({ profile })).tasks.find((m) => m.id === id)!
    const folder = join(home, 'plugin-data', 'hermes-hq-push', 'task-files', id)
    await mkdir(folder, { recursive: true })
    await symlink(file, join(folder, 'alias'))
    await assert.rejects(run({ ...before, rev: current.rev, action: 'file' }), /task folder/)
    ready = false
    await assert.rejects(run({ ...before, action: 'file' }), /original gateway/)
  },
)

test('a shared photo is attached by the id this window was given, never by a path', async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-task-shared-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const file = join(home, 'Study.jpg')
  await writeFile(file, 'picture')
  const stored: StoreDocument[] = []
  const run = taskDocuments({
    available: () => true,
    pick: async () => assert.fail('Opened the picker'),
    shared: (id) => (id === 'given' ? file : undefined),
    store: async (change) => {
      stored.push(change)
      return { list: { rev: 2, tasks: [] } }
    },
    files: { inspect: async () => assert.fail(), inspectTile: async () => assert.fail() },
  })
  const target = { profile: 'default', id: 't1', rev: 1, action: 'shared' as const }
  await assert.rejects(run({ ...target, file }), /Choose a task attachment/)
  assert.ok((await run({ ...target, file: 'given' })).list)
  assert.deepEqual(stored, [
    {
      profile: 'default',
      id: 't1',
      rev: 1,
      action: 'file',
      name: 'Study.jpg',
      data: Buffer.from('picture').toString('base64'),
    },
  ])
  assert.equal(allowsRead('taskDocument', target), false)
})
