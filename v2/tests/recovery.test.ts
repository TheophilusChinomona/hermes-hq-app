import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Recovery } from '../electron/recovery'
import { nativeGroups, workspaceURL } from '../src/shared/native'
import type { Outgoing } from '../src/shared/types'

const message: Outgoing = {
  id: 'test-turn',
  profile: 'jasper',
  text: 'Review the sample',
  files: [
    {
      id: 'test',
      name: 'sample.txt',
      path: '/home/never-restored/sample.txt',
      mime: 'text/plain',
      bytes: 20,
    },
  ],
}
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
}

test('an interrupted send survives restart and belongs to the original profile and home', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let home = '/one'
  const open = () => new Recovery(dir, cipher, () => home)
  const r = open()
  await assert.rejects(
    r.track(
      message,
      async (assign) => {
        assign('target')
        assert.deepEqual(r.list(), [])
        assert.throws(() => r.dismiss(message.id, message.profile), /still being sent/)
        assert.equal(open().list()[0].sid, 'target')
        throw new Error('Disconnected')
      },
      () => assert.fail(),
    ),
    /Disconnected/,
  )
  const path = join(dir, 'unconfirmed.bin')
  assert.equal(readFileSync(path).includes(message.text), false)
  assert.equal(cipher.decryptString(readFileSync(path)).includes('never-restored'), false)
  const restarted = open()
  home = '/two'
  assert.deepEqual(restarted.list(), [])
  restarted.dismiss(message.id, message.profile)
  home = '/one'
  restarted.dismiss(message.id, 'scout')
  assert.equal(restarted.list()[0].text, message.text)
  assert.deepEqual(restarted.list()[0].files, ['sample.txt'])
  await restarted.track(
    message,
    async () => ({ sid: 'target', run: 'receipt', status: 'unknown' }),
    () => assert.fail(),
  )
  assert.equal(restarted.list().length, 1)
  assert.equal(restarted.list()[0].admission, 'receipt')
  await assert.rejects(
    restarted.track(
      message,
      async () => {
        throw new Error('Retry interrupted')
      },
      () => assert.fail(),
    ),
    /Retry interrupted/,
  )
  assert.equal(restarted.list()[0].admission, 'receipt')
  assert.equal(restarted.list()[0].sid, 'target')
  await restarted.track(
    message,
    async () => ({ sid: 'target', run: 'receipt', status: 'queued' }),
    () => assert.fail(),
  )
  assert.equal(existsSync(path), false)
})
test('a restarted delivery check keeps its gateway timestamp private and reuses it on retry', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const open = () => new Recovery(dir, cipher, () => '/one')
  const send = { ...message, sid: 'chat', files: [], after: 27, afterAt: 1717500000000 }
  await open().track(send, async () => ({ accepted: false }), () => assert.fail())
  const restored = open()
  assert.equal('afterAt' in restored.list()[0], false)
  const retry = await restored.draft(send.profile, send.id)
  assert.equal(retry.afterAt, send.afterAt)
  await restored.track({ ...retry, afterAt: undefined }, async () => ({ accepted: false }), () => assert.fail())
  assert.equal(open().evidence(send.profile, send.sid)[0].afterAt, send.afterAt)
})

test('a new project draft is released only after Hermes assigns its session', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-project-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const saved: string[] = []
  const recovery = new Recovery(dir, cipher, () => '/one', undefined, (id) => saved.push(id))
  const project = { id: 'doc', name: 'Work notes' }
  const draft = { ...message, files: [], fresh: true, project, draftTitle: 'Studio review' }
  await assert.rejects(
    recovery.track(draft, async () => { throw new Error('Unsupported project') }, () => assert.fail()),
    /Unsupported project/,
  )
  assert.deepEqual(saved, [])
  assert.deepEqual((await recovery.draft(draft.profile, draft.id)).project, project)
  assert.equal((await recovery.draft(draft.profile, draft.id)).draftTitle, draft.draftTitle)
  await recovery.track(
    draft,
    async (assign) => {
      assert.deepEqual(saved, [])
      assign('project-session')
      assert.deepEqual(saved, [draft.id])
      assign('project-session', draft.text)
      return { sid: 'project-session', run: 'receipt', status: 'queued' }
    },
    () => assert.fail(),
  )
  assert.deepEqual(saved, [draft.id])
  assert.deepEqual(recovery.list(), [])
})
test('unavailable encryption never stores plaintext or retries a delivered turn', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const r = new Recovery(dir, { ...cipher, isEncryptionAvailable: () => false }, () => '/one')
  let warns = 0,
    sent = 0
  const result = await r.track(
    message,
    async () => {
      sent++
      return { accepted: true }
    },
    () => warns++,
  )
  assert.ok(result.accepted)
  assert.ok(warns)
  assert.equal(sent, 1)
  assert.equal(existsSync(join(dir, 'unconfirmed.bin')), false)
})
test('workspace can route only named destinations with no user data', () => {
  const ids = nativeGroups.flatMap((group) => group.entries.map((e) => e.id))
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.equal(workspaceURL(id), 'hqbot-workspace://open/' + id)
  for (const id of ['gateway?host=other', 'file:///example', '../settings', 'toString', 'gateway#x', ''])
    assert.throws(() => workspaceURL(id))
})
test('a missing working folder keeps both the unsent text and its recovery copy until a session exists', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-folder-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const saved: string[] = []
  const recovery = new Recovery(dir, cipher, () => '/one', undefined, (id) => saved.push(id))
  for (const fresh of [true, false]) {
    const draft = { ...message, id: 'new-' + fresh, files: [], fresh, sid: undefined }
    await assert.rejects(
      recovery.track(draft, async () => { throw new Error('Choose the working folder again') }, () => assert.fail()),
      /working folder/,
    )
    assert.ok(!saved.includes(draft.id))
    assert.equal((await recovery.draft(draft.profile, draft.id)).text, draft.text)
    await recovery.track(draft, async (assign) => {
      assign('assigned')
      assert.ok(saved.includes(draft.id))
      return { accepted: true }
    }, () => assert.fail())
  }
  assert.deepEqual(recovery.list(), [])
})
