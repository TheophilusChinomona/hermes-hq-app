import { windows } from './support/platform'
import { hold } from './support/hold'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile, realpath } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { DeviceAttachmentLimit } from '../electron/attachmentLimit'
import { megabyte } from '../src/shared/attachmentLimit'
import { Files, replyImageBytes } from '../electron/files'
import { Uploads } from '../electron/uploads'
import { groupFileError, roomAttachments } from '../src/shared/room-files'
import { extractFiles } from '../src/shared/messages'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { Message } from '../src/shared/types'
import { wav } from '../src/shared/voiceMemo'

async function folder(t: import('node:test').TestContext) {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'hq-files-')))
  t.after(async () => rm(path, { force: true, recursive: true }))
  return path
}
test('a device limit applies to local and remote windows, survives restart and protects staged retries', async (t) => {
  const dir = await folder(t)
  const otherDevice = await folder(t)
  const setting = new DeviceAttachmentLimit(dir)
  assert.equal(setting.read(), 100)
  const path = join(dir, 'sample.txt')
  await writeFile(path, Buffer.alloc(megabyte + 1))
  const local = new Files(dir, false, undefined, setting.read)
  const remote = new Files(dir, true, undefined, setting.read)
  const staged = await remote.pick(path)
  const small = await remote.stage('small.txt', new ArrayBuffer(3))
  setting.set(1)
  for (const bad of [0, -1, 1.5, NaN, Infinity, 101, '2', null])
    assert.throws(() => setting.set(bad as number))
  assert.equal(new DeviceAttachmentLimit(dir).read(), 1)
  assert.equal(new DeviceAttachmentLimit(otherDevice).read(), 100)
  await assert.rejects(local.pick(path), /1 MB limit/)
  await assert.rejects(remote.inspect(path), /1 MB limit/)
  await assert.rejects(remote.stage('large.txt', new ArrayBuffer(megabyte + 1)), /1 MB limit/)
  assert.equal((await local.stage('fits.txt', new ArrayBuffer(megabyte))).bytes, megabyte)
  let calls = 0
  const client = {
    request: async () => {
      calls++
      throw Error('unexpected upload')
    },
  } as unknown as GatewayClient
  const files = [small, { ...staged, bytes: 1 }]
  await assert.rejects(remote.attach(client, 'original', files, 'retry'), /1 MB limit/)
  await assert.rejects(
    remote.sendGroup(client, {
      profile: 'room:studio',
      sid: 'studio',
      id: 'turn',
      text: 'Look',
      files,
    }),
    /1 MB limit/,
  )
  assert.equal(calls, 0)
  setting.set(100)
  assert.equal(new DeviceAttachmentLimit(dir).read(), 100)
  assert.equal((await remote.recover(remote.draftGrant(staged.id))).bytes, megabyte + 1)
  await writeFile(join(dir, 'attachment-limit-mb'), 'null')
  assert.equal(new DeviceAttachmentLimit(dir).read(), 100)
})
test('clipboard files get a private unique folder and never overwrite each other', async (t) => {
  const dir = await folder(t)
  const files = new Files(dir)
  const a = await files.stage('../../notes.txt', new TextEncoder().encode('A').buffer)
  const b = await files.stage('notes.txt', new TextEncoder().encode('B').buffer)
  assert(a.path!.startsWith(join(dir, 'Attachments') + sep))
  assert.notEqual(a.path, b.path)
  if (!windows) assert.equal((await stat(a.path!)).mode & 0o077, 0)
  assert.equal((await files.inspect(a.path!)).data, 'A')
  assert.equal(await readFile(b.path!, 'utf8'), 'B')
  await assert.rejects(files.stage('big.txt', new ArrayBuffer(26 * 1024 * 1024)), /25 MB/)
})
test('file previews need an explicit pick or a file reference from a conversation', async (t) => {
  const dir = await folder(t)
  const files = new Files(dir)
  const path = join(dir, 'a space.md')
  await writeFile(path, 'Sample text')
  await assert.rejects(files.inspect(path), /Select/)
  const rows: Message[] = [{ id: '1', role: 'user', time: 10, ...extractFiles('@file:`a space.md`', true) }]
  files.track(rows)
  await assert.rejects(files.inspect('a space.md'), /Select/)
  files.track(rows, dir)
  assert.equal(rows[0].files?.[0].path, path)
  assert.equal((await files.inspect(path)).data, 'Sample text')
  const other = join(dir, 'reply.md')
  await writeFile(other, 'From the agent')
  files.track([{ role: 'assistant', id: 'x', time: 1, text: '[Read it](' + other + ')' }])
  assert.equal((await files.inspect(other)).data, 'From the agent')
})
test('attachments are sent from the chosen host path, ignoring renderer path changes', async (t) => {
  const dir = await folder(t)
  const files = new Files(dir)
  const path = join(dir, 'one.txt')
  await writeFile(path, 'File one')
  const item = await files.pick(path)
  const client = {
    request: async (method: string, p: Record<string, unknown>) => {
      assert.equal(method, 'file.attach')
      assert.equal(p.path, path)
      assert.equal(p.session_id, 'test')
      return { attached: true, ref_text: '@file:one.txt' }
    },
  } as unknown as GatewayClient
  const receipt = await files.attach(client, 'test', [
    { ...item, path: '/different.txt' },
    await files.pick(dir),
  ])
  assert.deepEqual(receipt.refs, ['@file:one.txt', '@folder:' + JSON.stringify(dir)])
  await assert.rejects(files.attach(client, 'test', [{ ...item, id: 'forged' }]), /again/)
  await assert.rejects(files.attach(client, 'test', Array(17).fill(item)), /16 files/)
})
test('group message limits are enforced as a batch before starting an upload', async (t) => {
  const dir = await folder(t)
  const files = new Files(dir)
  const a = await files.stage('a.txt', new TextEncoder().encode('note').buffer)
  const b = await files.pick(dir)
  assert.match(groupFileError(Array(9).fill(a))!, /8 files/)
  assert.match(groupFileError([{ ...a, bytes: 15_000_001 }])!, /15 MB/)
  assert.match(
    groupFileError([
      { ...a, bytes: 15_000_000 },
      { ...a, bytes: 10_000_001 },
    ])!,
    /25 MB/,
  )
  assert.equal(
    groupFileError([
      { ...a, bytes: 15_000_000 },
      { ...a, bytes: 10_000_000 },
    ]),
    undefined,
  )
  let calls = 0
  const client = {
    request: async () => {
      calls++
    },
  } as unknown as GatewayClient
  await assert.rejects(
    files.sendGroup(client, {
      profile: 'room:one',
      sid: 'one',
      text: '',
      id: 'request',
      files: [a, { ...b, mime: 'text/plain', bytes: 1 }],
    }),
    /individual files/,
  )
  await assert.rejects(
    files.sendGroup(client, { profile: 'room:one', sid: 'two', text: '', id: 'request', files: [a] }),
    /Select the group/,
  )
  assert.equal(calls, 0)
})
test('a group download is addressed by room and event and rejects damaged content', async (t) => {
  const dir = await folder(t)
  const files = new Files(dir)
  const input = [{ attachment_id: 'a', name: 'Note.md', mime: 'text/markdown', size: 1, path: '/fake.txt' }]
  const [f] = roomAttachments('one', 'event', input)
  assert.equal(f.path, undefined)
  let count = 0
  const client = {
    request: async (method: string, params: object) => {
      assert.equal(method, 'groups.attachment.download')
      assert.deepEqual(params, { room_id: 'one', event_id: 'event', attachment_id: 'a' })
      count++
      return { ...input[0], data_base64: 'YQ==', sha256: 'incorrect' }
    },
  } as unknown as GatewayClient
  await assert.rejects(files.getGroupFile(client, f.roomFile!), /incomplete/)
  await assert.rejects(files.getGroupFile(client, f.roomFile!), /incomplete/)
  assert.equal(count, 2)
})

test('inline thumbnails need a matching user image in this profile’s verified cache', async (t) => {
  const dir = await folder(t),
    files = new Files(dir),
    data = Buffer.from('image content')
  const digest = createHash('sha256').update(data).digest('hex')
  const cache = join(dir, 'cache/documents/native-inputs', digest)
  await mkdir(cache, { recursive: true })
  const path = join(cache, 'one.png')
  await writeFile(path, data)
  const user: Message = { id: 'u', role: 'user', time: 1, ...extractFiles('One\n@image:' + path, true) }
  const bot: Message = { id: 'a', role: 'assistant', time: 2, ...extractFiles('Two\nMEDIA: ' + path) }
  assert.equal(user.text, 'One')
  assert.equal(user.files?.[0]?.path, path)
  const previews = files.thumbnails!
  previews.offer([user], join(dir, 'other'), () => true)
  assert.equal(user.files?.[0].thumbnail, undefined)
  assert.equal(user.files?.[0].url, undefined)
  previews.offer([user, bot], dir, () => true)
  const ticket = user.files![0].thumbnail!
  assert.ok(ticket)
  assert.equal(user.files?.[0].url, undefined)
  assert.equal(await previews.resolve(ticket), 'data:image/png;base64,' + data.toString('base64'))
  assert.equal(bot.files?.[0].thumbnail, undefined)
  assert.equal(bot.files?.[0].url, undefined)
  await writeFile(path, 'changed')
  const changed: Message = {
    id: 'v',
    role: 'user',
    time: 1,
    ...extractFiles('[Image attached at: ' + path + ']', true),
  }
  previews.offer([changed], dir, () => true)
  assert.equal(await previews.resolve(changed.files![0].thumbnail!), undefined)
  assert.equal(await previews.resolve(ticket), undefined)
  assert.equal(changed.files?.[0].path, path)
  assert.equal(changed.files?.[0].url, undefined)
})

test('a reply picture loads only when delivered from the Bot’s folder or the chat workspace', async (t) => {
  const dir = await folder(t)
  const home = join(dir, 'bot')
  const work = join(dir, 'project')
  const other = join(dir, 'private')
  for (const path of [home, work, other]) await mkdir(path)
  let limit = 100
  const files = new Files(dir, false, undefined, () => limit)
  const add = async (path: string, data = 'picture') => {
    await writeFile(path, data)
    files.track([{ id: 'a', role: 'assistant', time: 1, ...extractFiles('MEDIA:' + path) }])
    return path
  }
  const roots = [home, work, undefined]
  const own = await add(join(home, 'one.png'))
  assert.equal((await files.replyImage(own, roots))?.data, 'data:image/png;base64,' + Buffer.from('picture').toString('base64'))
  assert.ok(await files.replyImage(await add(join(work, 'two.jpg')), roots))
  const secret = await add(join(other, 'three.png'))
  assert.equal(await files.replyImage(secret, roots), undefined)
  assert.equal((await files.inspect(secret)).type, 'image')
  // Neither a link out of the folder nor a sibling with the same prefix counts.
  const link = join(home, 'link.png')
  await symlink(secret, link)
  files.track([{ id: 'b', role: 'assistant', time: 1, ...extractFiles('MEDIA:' + link) }])
  assert.equal(await files.replyImage(link, roots), undefined)
  await mkdir(home + '-old')
  assert.equal(await files.replyImage(await add(join(home + '-old', 'x.png')), roots), undefined)
  // A workspace at or above the home folder grants nothing.
  assert.equal(await files.replyImage(secret, ['/', homedir()]), undefined)
  await writeFile(join(home, 'unmentioned.png'), 'picture')
  assert.equal(await files.replyImage(join(home, 'unmentioned.png'), roots), undefined)
  for (const name of ['page.html', 'drawing.svg'])
    assert.equal(await files.replyImage(await add(join(home, name)), roots), undefined)
  files.track([{ id: 'c', role: 'assistant', time: 1, ...extractFiles('MEDIA:' + join(home, 'gone.png')) }])
  assert.equal(await files.replyImage(join(home, 'gone.png'), roots), undefined)
  const large = await add(join(home, 'large.png'), 'x'.repeat(megabyte + 1))
  assert.ok(await files.replyImage(large, roots))
  limit = 1
  assert.equal(await files.replyImage(large, roots), undefined)
  limit = 100
  await writeFile(large, Buffer.alloc(replyImageBytes + 1))
  assert.equal(await files.replyImage(large, roots), undefined)
})

test('a cancelled room upload cannot submit later, cancel a retry or overwrite its file progress', async t => {
  const dir = await folder(t)
  const updates: string[] = []
  const files = new Files(dir, true, (_id, _file, status) => updates.push(status))
  const staged = await files.stage('map.txt', new TextEncoder().encode('north').buffer)
  const payload = { profile: 'room:example', sid: 'example', id: 'first', text: 'Review', files: [staged] }
  const uploads = new Uploads()
  const signals = [hold(), hold()]
  const starts = [hold(), hold()]
  const sending = hold()
  const submit = hold()
  const calls: string[] = []
  let count = 0
  const client = { request: async (method: string, params: { data_base64: string }) => {
    calls.push(method)
    if (method === 'groups.send') {
      sending.resolve()
      await submit.promise
      return { accepted: true }
    }
    const index = count++
    starts[index].resolve()
    await signals[index].promise
    const data = Buffer.from(params.data_base64, 'base64')
    return { attachment_id: 'sample', kind: 'file', name: 'map.txt', mime: 'text/plain',
      size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  } } as unknown as GatewayClient
  const run = (token: string) => uploads.prepare({ ...payload, uploadAttempt: token },
    upload => files.sendGroup(client, payload, upload))
  const request = { id: payload.id, profile: payload.profile, attempt: 'original' }
  const first = run('original')
  await starts[0].promise
  assert.equal(uploads.cancel({ ...request, profile: 'room:other' }), false)
  assert.equal(uploads.cancel({ ...request, id: 'other' }), false)
  assert.equal(uploads.cancel(request), true)
  assert.equal(uploads.cancel(request), false)
  await assert.rejects(first, /cancelled before sending/)
  const second = run('retry')
  await starts[1].promise
  signals[0].resolve()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.deepEqual(updates, ['uploading', 'uploading'])
  assert.equal(uploads.cancel(request), false)
  signals[1].resolve()
  await sending.promise
  assert.equal(uploads.cancel({ ...request, attempt: 'retry' }), false)
  submit.resolve()
  assert.equal((await second).accepted, true)
  assert.deepEqual(calls, ['groups.attachment.upload', 'groups.attachment.upload', 'groups.send'])
  assert.deepEqual(updates, ['uploading', 'uploading', 'uploaded'])
})

test('a voice memo in a gateway-run group is one MEDIA line, sent alone', async () => {
  const files = new Files(tmpdir())
  const memo = await files.memo(wav(new Float32Array(32)), { transcript: 'Bring oak.' })
  const sent: Record<string, unknown>[] = []
  const client = { request: async (method: string, params: Record<string, unknown>) => {
    assert.equal(method, 'groups.send')
    sent.push(params)
    return { accepted: true }
  } } as unknown as GatewayClient
  const payload = { profile: 'room:one', sid: 'one', id: 'memo-1', text: ' Friday ', files: [memo] }
  let committed = 0
  const upload = { signal: new AbortController().signal, commit: () => { committed++ } }
  await files.sendGroup(client, payload, upload, async () => 'MEDIA:"/files/voice-memo.wav"')
  assert.deepEqual(sent, [{ room_id: 'one', event_id: 'memo-1', payload: { text: 'MEDIA:"/files/voice-memo.wav"\n\nFriday', thread_id: 'memo-1' } }])
  assert.equal(committed, 1)
  await assert.rejects(files.sendGroup(client, { ...payload, files: [memo, memo] }, upload, async () => ''), /on its own/)
  await assert.rejects(files.sendGroup(client, payload, upload), /on its own/)
  assert.equal(sent.length, 1)
})
