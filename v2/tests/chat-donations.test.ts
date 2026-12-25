import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { ChatDonations, donatedChat, donatedId } from '../electron/chatDonations'
import type { Notice } from '../src/shared/notifications'

const scope = 'ab'.repeat(32)
const notice: Notice = {
  profile: 'otto',
  sid: 'live-1',
  chat: 'paper',
  place: 'Paper proof',
  title: 'Otto',
  detail: 'The secret text',
  category: 'replies',
}

test('a chat that alerts is told to macOS with its names and face, and never its message', async () => {
  const sent: Record<string, unknown>[] = []
  const donations = new ChatDonations(() => async (request) => {
    sent.push(request)
    return {}
  })
  donations.donate(notice, scope, 'Otto', 'v2', { toPNG: () => Buffer.from('face') })
  assert.equal(sent.length, 1)
  assert.deepEqual(
    { ...sent[0], conversation: '' },
    {
      action: 'donate',
      sender: 'Otto',
      handle: 'otto',
      chat: 'Paper proof',
      group: scope.slice(0, 32),
      conversation: '',
      face: Buffer.from('face').toString('base64'),
    },
  )
  assert.equal(JSON.stringify(sent).includes('secret'), false)
  assert.deepEqual(donatedChat(sent[0].conversation), {
    scope: scope.slice(0, 32),
    profile: 'otto',
    sid: 'paper',
    generation: 'v2',
  })
  // A test, a task, a delivery, mail and a chat nobody knows teach it nothing.
  for (const change of [
    { test: true },
    { task: 't1' },
    { delivery: true },
    { mail: true },
    { sid: undefined, chat: undefined },
  ])
    donations.donate({ ...notice, ...change }, scope, 'Otto', '')
  donations.donate(notice, scope, '  ', '')
  assert.equal(sent.length, 1)
  for (const place of ['Untitled chat', 'Otto', undefined]) {
    donations.donate({ ...notice, place }, scope, 'Otto', '')
    assert.equal(sent.pop()!.chat, '')
  }
  donations.forget(scope)
  assert.deepEqual(sent[1], { action: 'forgetChats', group: scope.slice(0, 32) })
  new ChatDonations(() => undefined).donate(notice, scope, 'Otto', '')
  new ChatDonations(() => async () => {
    throw Error('declined')
  }).donate(notice, scope, 'Otto', '')
  await new Promise(setImmediate)
})
test('a suggestion opens only a chat id that HQ wrote', () => {
  const chat = { scope: scope.slice(0, 32), profile: 'main', sid: 'agent:main:main', generation: '' }
  assert.deepEqual(donatedChat(donatedId(chat)), chat)
  const pack = (value: unknown) => chat.scope + '.' + Buffer.from(JSON.stringify(value)).toString('base64url')
  for (const id of [
    '',
    'paper',
    undefined,
    5,
    chat.scope + '.!!',
    pack({}),
    pack(['a', 'b']),
    pack(['', 'b', '']),
    pack(['a', 5, '']),
    pack(['a', 'b'.repeat(600), '']),
    'zz' + donatedId(chat),
  ])
    assert.equal(donatedChat(id), undefined)
})
test(
  'macOS gets names without text, and only a chosen suggestion reaches HQ',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const work = await mkdtemp(join(tmpdir(), 'hq-donations-'))
    t.after(() => rm(work, { recursive: true, force: true }))
    const sources = (await readdir('electron/mac'))
      .filter((name) => name.endsWith('.swift'))
      .map((name) => join('electron/mac', name))
    const run = promisify(execFile),
      program = join(work, 'DonationTest')
    await run('/usr/bin/xcrun', [
      'swiftc',
      '-target',
      (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
      '-parse-as-library',
      ...sources,
      'tests/chat-donations-native.swift',
      '-o',
      program,
    ])
    assert.match((await run(program, [], { cwd: work })).stdout, /Verified chat donations/)
  },
)
