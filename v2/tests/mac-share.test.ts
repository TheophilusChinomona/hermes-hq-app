import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Files } from '../electron/files'
import { MacShares, shareTicket } from '../electron/macShare'
import { nativeShareFile, shareFile } from './support/share'
import { allowsRead } from '../src/shared/readOnly'

async function fixture(t: import('node:test').TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'hq-share-'))
  const events: string[] = []
  const inbox = new MacShares(root, (id) => events.push(id))
  let writable = true
  const host = {
    root,
    files: new Files(root, false, undefined, () => 1),
    writable: () => writable,
    move: (id: string) => {
      if (id !== 'second') throw Error('Unknown gateway')
    },
  }
  t.after(async () => {
    inbox.close()
    await rm(root, { force: true, recursive: true })
  })
  const peek = async (gateway = 'first') => (await inbox.run(gateway, { action: 'peek' }, host)).items
  return {
    inbox,
    root,
    events,
    host,
    peek,
    lock: () => {
      writable = false
    },
  }
}

test('Only the selected gateway can accept a share and moving it rotates the opaque review ticket', async (t) => {
  const { inbox, root, events, host, peek, lock } = await fixture(t)
  const doc = await shareFile(root)
  const ticket = await inbox.receive(doc, 'first')
  assert.notEqual(shareTicket(doc), ticket)
  const items = (await peek())!
  assert.equal(await peek('second'), undefined)
  assert.equal(items.ticket, ticket)
  assert.equal(items.files.length, 2)
  const keys = [items.files[0].key]
  await assert.rejects(
    inbox.run('first', { action: 'prepare', ticket, keys: ['../../fake'] }, host),
    /available/,
  )
  await assert.rejects(
    inbox.run('first', { action: 'prepare', ticket, keys: [...keys, ...keys] }, host),
    /available/,
  )
  await assert.rejects(
    inbox.run('first', { action: 'move', ticket, keys, gateway: 'stale', message: 'revised' }, host),
    /Unknown/,
  )
  await inbox.run('first', { action: 'move', ticket, keys, gateway: 'second', message: 'revised' }, host)
  assert.deepEqual(events, ['first', 'first', 'second'])
  assert.equal(await peek(), undefined)
  const next = (await peek('second'))!
  assert.equal(next.message, 'revised')
  assert.notEqual(next.ticket, ticket)
  assert.equal(next.files.length, 1)
  await assert.rejects(inbox.run('second', { action: 'finish', ticket }, host), /available/)
  const prepare = { action: 'prepare', keys, ticket: next.ticket } as const
  const { files } = await inbox.run('second', prepare, host)
  assert.equal(await readFile(files![0].path!, 'utf8'), 'A4 paper')
  lock()
  assert.equal(allowsRead('macShare', prepare), false)
  await assert.rejects(inbox.run('second', prepare, host), /writable/)
  await inbox.run('second', { action: 'finish', ticket: next.ticket }, host)
  assert.equal(await peek('second'), undefined)
  assert.equal((await readFile(doc)).length > 0, true)
})
test('Damaged documents and symlinks cannot supply paths, extra bytes, unlimited files or empty messages', async (t) => {
  const { root, inbox, peek } = await fixture(t)
  for (const name of ['../escape', '/private/file', '.', '..', 'x\\file', 'invoice\u202Etxt', '']) {
    const path = await shareFile(root, '', [{ name, data: 'data' }])
    await assert.rejects(inbox.receive(path, 'first'), /Could not read/)
  }
  const docs = [
    await shareFile(root, '', []),
    await shareFile(
      root,
      'test',
      Array.from({ length: 11 }, () => ({ name: 'a', data: 'a' })),
    ),
    await shareFile(root, 'a'.repeat(262145), []),
    await shareFile(root, '', undefined, {
      format: 'HQBotShare1',
      message: 'x',
      files: [{ name: 'file', bytes: 1 }],
    }),
    await shareFile(root, '', undefined, {
      format: 'HQBotShare1',
      message: 'x',
      files: [{ name: 'file', bytes: 104857601 }],
    }),
  ]
  const clipped = await shareFile(root)
  await truncate(clipped, 14)
  const link = join(root, 'HQBot-' + randomUUID() + '.hqshare')
  await symlink(await shareFile(root), link)
  for (const path of [...docs, link, clipped])
    await assert.rejects(inbox.receive(path, 'first'), /Could not read/)
  assert.equal(await peek(), undefined)
  assert.deepEqual(await readdir(join(root, 'Incoming Shares')), [])
})
test('Device attachment limits and queued shares are independent, and dropping a saved gateway clears staged files', async (t) => {
  const { root, inbox, peek, host } = await fixture(t)
  const ticket = await inbox.receive(
    await shareFile(root, 'first', [{ name: 'big.txt', data: 'a'.repeat(1048600) }]),
    'first',
  )
  const first = (await peek())!
  await inbox.receive(await shareFile(root, 'second', []), 'first')
  await assert.rejects(
    inbox.run('first', { action: 'prepare', ticket, keys: [first.files[0].key] }, host),
    /1 MB limit/,
  )
  assert.equal((await peek())?.message, 'first')
  await inbox.run('first', { action: 'finish', ticket }, host)
  assert.equal((await peek())?.message, 'second')
  inbox.forget('first')
  assert.equal(await peek(), undefined)
})

test('Concurrent activation cannot move a pending share or silently promote a document into Ask', async (t) => {
  const { inbox, root, events, host, peek, lock } = await fixture(t)
  const doc = await shareFile(root)
  const receiving = inbox.receive(doc, 'first')
  await assert.rejects(inbox.receive(doc, 'second'), /already being shared/)
  const ticket = await receiving
  assert.equal(await peek('second'), undefined)
  assert.deepEqual(events, ['first'])
  const message = (await peek())!.message
  await assert.rejects(inbox.forShortcut(doc, message, host), /Could not read/)
  const folder = join(root, 'HQBot-Share-' + randomUUID())
  await mkdir(folder)
  const archive = await shareFile(folder, message)
  await assert.rejects(inbox.forShortcut(archive, 'Different message', host), /Could not read/)
  await assert.rejects(
    inbox.forShortcut(await shareFile(folder, message, []), message, host),
    /Could not read/,
  )
  lock()
  await assert.rejects(inbox.forShortcut(archive, message, host), /Could not read/)
  assert.equal((await peek())!.ticket, ticket)
  await inbox.run('first', { action: 'finish', ticket }, host)
  assert.equal(await peek(), undefined)
  assert.equal((await readdir(root)).includes('Attachments'), false)
})

test(
  'The native picker rejects stale files and preserves reviewed text, Finder files and a GPS-free JPEG',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { root, inbox, peek, host } = await fixture(t)
    const ticket = await inbox.receive(await nativeShareFile(root), 'first')
    const items = (await peek())!
    assert.equal(items.message, 'Choose linen\nhttps://example.test/paper')
    assert.deepEqual(
      items.files.map((f) => f.name),
      ['Study.jpg', 'Proof.txt'],
    )
    host.files = new Files(root)
    const { files } = await inbox.run(
      'first',
      { action: 'prepare', ticket, keys: items.files.map((f) => f.key) },
      host,
    )
    const large = await readFile(files![1].path!)
    assert.equal(large.length, 1048600)
    assert.ok(large.equals(Buffer.alloc(large.length, 0x41)))
    assert.equal((await readFile(files![0].path!)).subarray(0, 2).toString('hex'), 'ffd8')
    await inbox.run('first', { action: 'finish', ticket }, host)
  },
)

test('duplicate activation after receipt, move or dismissal cannot requeue the same source', async (t) => {
  const { inbox, root, host, peek } = await fixture(t)
  const doc = await shareFile(root)
  const ticket = await inbox.receive(doc, 'first')
  await assert.rejects(inbox.receive(doc, 'second'), /already being shared/)
  assert.equal(await peek('second'), undefined)
  await inbox.run('first', { action: 'move', ticket, keys: [], gateway: 'second', message: 'Draft' }, host)
  await assert.rejects(inbox.receive(doc, 'first'), /already being shared/)
  await inbox.run('second', { action: 'finish', ticket: (await peek('second'))!.ticket }, host)
  await assert.rejects(inbox.receive(doc, 'second'), /already being shared/)
  assert.equal(await peek('second'), undefined)
  assert.equal(await peek(), undefined)
  await inbox.receive(await shareFile(root), 'second')
  assert.ok(await peek('second'))
})

test('removing a gateway cancels only its in-flight review, even if the same ID is added back', async (t) => {
  const { inbox, root, events, peek } = await fixture(t)
  const doc = await shareFile(root)
  const other = await shareFile(root)
  const importing = inbox.receive(doc, 'first')
  const unaffected = inbox.receive(other, 'second')
  inbox.forget('first')
  await assert.rejects(importing, /Could not read/)
  await unaffected
  assert.equal(await peek(), undefined)
  assert.ok(await peek('second'))
  assert.deepEqual(events, ['second'])
  assert.equal((await readdir(join(root, 'Incoming Shares'))).length, 1)
})

test('a removed account cannot finish adopting a file into its attachment store', async (t) => {
  const { inbox, root, host, peek } = await fixture(t)
  const ticket = await inbox.receive(await shareFile(root), 'first')
  const keys = [(await peek())!.files[0].key]
  const pick = host.files.pick.bind(host.files)
  host.files.pick = async (...args) => {
    const file = await pick(...args)
    inbox.forget('first')
    return file
  }
  await assert.rejects(inbox.run('first', { action: 'prepare', ticket, keys }, host), /Could not attach/)
  assert.deepEqual(await readdir(join(root, 'Attachments')), [])
  assert.equal(await peek(), undefined)
})

test('a private picker hint selects one account for review, and a verified recent chat can be claimed once', async t => {
  const { inbox, root, host, peek } = await fixture(t)
  const chat = { sid: 'proof', title: 'Proof', started: 1, source: 'gui' }
  const target = { profile: 'jasper', chat }
  const route = { ...target, owner: 'v1', gateway: 'second' }
  const choice = inbox.choices.issue(route)
  const doc = () => shareFile(root, '', [], { format: 'HQBotShare1', message: 'Review', files: [], choice })
  const ticket = await inbox.receive(await doc(), 'first', r => r.owner === 'v1')
  assert.equal(await peek(), undefined)
  assert.deepEqual((await peek('second'))?.target, target)
  await assert.rejects(inbox.receive(await doc(), 'first', () => true))
  const active = { ...host, owner: () => 'v1', chats: async () => [chat] }
  const prepare = { action: 'prepare' as const, target, ticket, keys: [] }
  const claim = { action: 'claim' as const, ticket, target }
  await assert.rejects(inbox.run('second', claim, active))
  for (const current of [[], [{ ...chat, title: 'New' }], [{ ...chat, started: 2 }], [{ ...chat, sid: 'wrong' }]])
    await assert.rejects(inbox.run('second', prepare, { ...active, chats: async () => current }))
  await assert.rejects(inbox.run('second', prepare, { ...active, owner: () => 'recreated' }))
  await inbox.run('second', prepare, active)
  await assert.rejects(inbox.run('second', { ...claim, target: { ...target, chat: { ...chat, sid: 'other' } } }, active))
  await inbox.run('second', claim, active)
  assert.equal(await peek('second'), undefined)
  await assert.rejects(inbox.run('second', claim, active))
  await inbox.run('second', { action: 'finish', ticket }, active)
})

test('share destinations reject ambiguous, hidden, external, archived, task and main chats', async () => {
  const { recentChats, ShareChoices } = await import('../electron/shareChats')
  const row = (id: string, patch = {}) => ({
    id, session_id: id, title: 'Proof', started_at: 10, message_count: 2, source: 'gui', running: false, ...patch,
  })
  const rows = [row('ok'), row('ok2'), row('main'), row('cron_work'), row('duplicate'), row('duplicate'),
    row('draft-new'), row('hidden', { hidden: true }), row('archived', { archived: true }),
    row('task', { task_id: 'work' }), row('busy', { running: true }), row('sms', { source: 'sms' })]
  assert.deepEqual(recentChats(rows, 'main').map(c => c.sid), ['ok', 'ok2'])
  const choices = new ShareChoices()
  const route = { profile: 'jasper', gateway: 'studio', owner: 'private' }
  const id = choices.issue(route, 0)
  assert.throws(() => choices.take(id, 301000))
  const next = choices.issue(route)
  choices.forget(route.gateway)
  assert.throws(() => choices.take(next))
})
