import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, truncate, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { Files } from '../electron/files'
import { MacShares, shareSendTicket, shareTicket } from '../electron/macShare'
import { sendOutcome, shareBusy } from '../src/shared/shareSend'
import type { ShareStep } from '../src/shared/macShare'
import { nativeShareFile, shareFile } from './support/share'
import { allowsRead } from '../src/shared/readOnly'
import { macOnly } from './support/platform'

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
test('Damaged documents and symlinks cannot supply paths, extra bytes, unlimited files or empty messages', macOnly, async (t) => {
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
  const many = Array.from({ length: 40 }, (_, i) => row('chat-' + i))
  const listed = recentChats(many, undefined, new Set(['chat-35', 'gone'])).map(c => c.sid)
  assert.deepEqual([listed.length, listed.at(-1)], [21, 'chat-35'])
  const choices = new ShareChoices()
  const route = { profile: 'jasper', gateway: 'studio', owner: 'private' }
  const id = choices.issue(route, 0)
  assert.throws(() => choices.take(id, 301000))
  const next = choices.issue(route)
  choices.forget(route.gateway)
  assert.throws(() => choices.take(next))
})

async function sending(t: import('node:test').TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'hq-share-'))
  const asked: string[] = [], told: [string, ShareStep][] = [], reviews: string[] = []
  const inbox = new MacShares(root, (id) => reviews.push(id), (id, ticket) => asked.push(id + ':' + ticket), (source, step) => told.push([source, step]))
  let owner = 'v1'
  const chat = { sid: 'proof', title: 'Proof', started: 1, source: 'gui' }
  const host = {
    root, files: new Files(root), writable: () => true, move: () => {}, owner: () => owner, chats: async () => [chat],
  }
  t.after(async () => { inbox.close(); await rm(root, { force: true, recursive: true }) })
  const document = async (choice?: string) => {
    const path = await shareFile(root, '', [{ name: 'Proof.txt', data: 'A4 paper' }],
      { format: 'HQBotShare1', message: 'Print this', files: [{ name: 'Proof.txt', bytes: 8 }], choice })
    const next = join(root, basename(path).replace('HQBot-', 'HQBot-Send-'))
    await rename(path, next)
    return next
  }
  return { inbox, host, asked, told, reviews, chat, document, recreate: () => { owner = 'v2' } }
}

test('the share sheet can send only to a destination it was given, once, and hears each step', async (t) => {
  const { inbox, host, asked, told, reviews, chat, document } = await sending(t)
  await assert.rejects(inbox.receive(await document(), 'first', () => true), /Could not read/)
  await assert.rejects(inbox.receive(await document(randomUUID()), 'first', () => true), /Could not read/)
  const route = { gateway: 'second', profile: 'otto', owner: 'v1', chat }
  const choice = inbox.choices.issue(route)
  const path = await document(choice)
  const source = shareSendTicket(path)!.toLowerCase()
  assert.equal(shareTicket(path), undefined)
  const ticket = await inbox.receive(path, 'first', (r) => r.owner === 'v1')
  assert.deepEqual([asked, reviews], [['second:' + ticket], []])
  // It is never offered as a review as well.
  assert.deepEqual(await inbox.run('second', { action: 'peek' }, host), {})
  await assert.rejects(inbox.run('first', { action: 'direct', ticket }, host), /available/)
  const { items } = await inbox.run('second', { action: 'direct', ticket }, host)
  assert.deepEqual([items!.message, items!.target], ['Print this', { profile: 'otto', chat }])
  const other = { profile: 'herald' }
  await assert.rejects(inbox.run('second', { action: 'claim', ticket, target: other }, host), /available/)
  await assert.rejects(inbox.run('second', { action: 'report', ticket, step: 'sent' }, host), /available/)
  const { files } = await inbox.run('second', { action: 'prepare', ticket, keys: [], target: other }, host)
  assert.equal(await readFile(files![0].path!, 'utf8'), 'A4 paper')
  await inbox.run('second', { action: 'claim', ticket, target: other }, host)
  await assert.rejects(inbox.run('second', { action: 'claim', ticket, target: other }, host), /available/)
  await inbox.run('second', { action: 'report', ticket, step: 'sent' }, host)
  assert.deepEqual(told, [[source, 'sending'], [source, 'sent']])
  assert.throws(() => inbox.choices.take(choice))
  await assert.rejects(inbox.receive(path, 'first', () => true), /already being shared/)
})

test('a send that never left can be tried again, and one the sheet stopped waiting for never begins', async (t) => {
  const { inbox, host, told, document, recreate } = await sending(t)
  const route = { gateway: 'first', profile: 'otto', owner: 'v1', fresh: true }
  const choice = inbox.choices.issue(route)
  const ticket = await inbox.receive(await document(choice), 'first', () => true)
  await inbox.run('first', { action: 'report', ticket, step: 'busy' }, host)
  assert.deepEqual(inbox.choices.take(choice), route)
  inbox.choices.restore(choice, route)

  const old = await document(choice)
  await utimes(old, new Date(Date.now() - 46_000), new Date(Date.now() - 46_000))
  const late = await inbox.receive(old, 'first', () => true)
  for (const action of ['direct', 'prepare', 'claim'] as const)
    await assert.rejects(inbox.run('first', { action, ticket: late, keys: [], target: { profile: 'otto' } }, host), /available/)
  await inbox.run('first', { action: 'report', ticket: late, step: 'failed' }, host)

  const next = await inbox.receive(await document(choice), 'first', () => true)
  await inbox.run('first', { action: 'prepare', ticket: next, keys: [] }, host)
  recreate()
  await assert.rejects(inbox.run('first', { action: 'claim', ticket: next, target: { profile: 'otto' } }, host), /available/)
  inbox.forget('first')
  assert.deepEqual(told.map(([, step]) => step), ['busy', 'failed', 'failed'])
  assert.equal(allowsRead('macShare', { action: 'claim', ticket, target: { profile: 'otto' } }), false)
})

test('Cancel in the share sheet takes the document back, so the send never begins', async (t) => {
  const { inbox, host, told, document } = await sending(t)
  const path = await document(inbox.choices.issue({ gateway: 'first', profile: 'otto', owner: 'v1', fresh: true }))
  const ticket = await inbox.receive(path, 'first', () => true)
  await inbox.run('first', { action: 'prepare', ticket, keys: [] }, host)
  await rm(path)
  await assert.rejects(inbox.run('first', { action: 'claim', ticket, target: { profile: 'otto' } }, host), /available/)
  assert.deepEqual(told, [])
})

test('only a send that certainly failed is offered again', () => {
  assert.equal(sendOutcome({ status: 'started' } as never, undefined), 'sent')
  assert.equal(sendOutcome({ status: 'unknown' } as never, undefined), 'uncertain')
  assert.equal(sendOutcome(undefined, 'unknown'), 'uncertain')
  assert.equal(sendOutcome(undefined, 'failed'), 'failed')
  assert.equal(sendOutcome(undefined, undefined), 'failed')
  const idle = { prompts: [], queued: [] } as never as NonNullable<Parameters<typeof shareBusy>[0]>
  assert.equal(shareBusy(idle), false)
  assert.equal(shareBusy({ ...idle, running: true }), true)
  assert.equal(shareBusy(undefined), true)
})

test('a share shows its files’ pictures and other Bots’ chats without choosing or keeping anything', async (t) => {
  const { inbox, root, host, peek } = await fixture(t)
  const ticket = await inbox.receive(await shareFile(root, '', [{ name: 'Study.jpg', data: 'picture' }]), 'first')
  const [file] = (await peek())!.files
  const seen: string[] = []
  const active = {
    ...host, owner: (profile: string) => (profile === 'otto' ? 'v1' : undefined), chats: async () => [{ sid: 'proof', title: 'Proof', started: 1, source: 'gui' }],
    thumbnail: async (path: string) => {
      seen.push(basename(path))
      assert.equal(await readFile(path, 'utf8'), 'picture')
      return 'data:image/png;base64,AAAA'
    },
  }
  assert.deepEqual(await inbox.run('first', { action: 'thumbnail', ticket, key: file.key }, active), { thumbnail: 'data:image/png;base64,AAAA' })
  assert.match(seen[0], /^preview-.*\.jpg$/)
  const [folder] = await readdir(join(root, 'Incoming Shares'))
  assert.deepEqual(await readdir(join(root, 'Incoming Shares', folder)), [file.key])
  for (const q of [{ ticket, key: '../../x' }, { ticket: randomUUID(), key: file.key }])
    assert.deepEqual(await inbox.run('first', { action: 'thumbnail', ...q }, active), {})
  assert.deepEqual(await inbox.run('first', { action: 'thumbnail', ticket, key: file.key }, { ...active, thumbnail: async () => { throw Error('no') } }), {})
  assert.equal((await inbox.run('first', { action: 'recent', ticket, profile: 'otto' }, active)).chats?.length, 1)
  await assert.rejects(inbox.run('first', { action: 'recent', ticket, profile: 'other' }, active), /available/)
  // Listing another Bot's chats is not choosing it.
  await assert.rejects(inbox.run('first', { action: 'prepare', ticket, keys: [], target: { profile: 'otto' } }, active), /available/)
  assert.equal(allowsRead('macShare', { action: 'recent' }), false)
})
