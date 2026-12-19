import assert from 'node:assert/strict'
import { mkdtemp, realpath, rename, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Continuity } from '../electron/continuity'
import { Files } from '../electron/files'
import { MediaStreams } from '../electron/mediaStreams'
import { keyFor } from '../src/shared/identity'
import { hold } from './support/hold'

async function folder(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-media-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('a paused large recording bounds read-ahead and cancelling a seek leaves the next range usable', async (t) => {
  const root = await folder(t)
  const source = join(root, 'press.webm')
  const size = 32 * 1024 * 1024
  await writeFile(source, 'frame')
  await truncate(source, size)
  class Recording extends MediaStreams {
    handle(ticket: string) {
      return this.entries.get(ticket)!.file!
    }
  }
  const media = new Recording()
  t.after(() => media.clear())
  const { ticket, data } = await media.open(source, 'video/webm')
  const reads = t.mock.method(media.handle(ticket!), 'read')
  const response = await media.serve(new Request(data!, { headers: { range: 'bytes=0-' } }))
  assert.equal(response.status, 206)
  const reader = response.body!.getReader()
  const first = await reader.read()
  assert.equal(new TextDecoder().decode(first.value?.subarray(0, 5)), 'frame')
  // A paused consumer should leave only a handful of 256 KiB chunks in flight.
  // Keep the source sparse and count actual descriptor reads, not RSS noise.
  await delay(150)
  const queued = reads.mock.callCount()
  await reader.cancel()
  assert.ok(queued <= 4, 'read ' + queued + ' chunks for one requested chunk')
  const tail = await media.serve(new Request(data!, { headers: { range: 'bytes=-16' } }))
  assert.equal(tail.headers.get('content-range'), 'bytes ' + (size - 16) + '-' + (size - 1) + '/' + size)
  assert.equal((await tail.arrayBuffer()).byteLength, 16)
  media.release(ticket!)
  assert.equal((await media.serve(new Request(data!))).status, 404)
})

test('a file replaced while the next draft file is slow requires a new pick before the batch opens', async (t) => {
  const root = await folder(t)
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  }
  const profile = 'jasper'
  const ref = { profile, key: keyFor(profile, 'paper') }
  const files = new Files(root)
  const old = new Continuity(root, cipher, files, () => root)
  const sample = await files.stage('swatch.webm', new ArrayBuffer(1024))
  const slow = await files.stage('press.wav', new ArrayBuffer(512))
  old.remember({ ...ref, ids: [sample.id, slow.id] })
  const reopened = new Files(root)
  const drafts = new Continuity(root, cipher, reopened, () => root)
  t.after(() => drafts.endRestore())
  const started = hold(),
    release = hold()
  const prepare = reopened.prepareRecovery.bind(reopened)
  t.mock.method(reopened, 'prepareRecovery', async (grant: Parameters<typeof prepare>[0]) => {
    if (grant.file.id === slow.id) {
      started.resolve()
      await release.promise
    }
    return prepare(grant)
  })
  drafts.index('opening')
  const pending = drafts.restore({ ...ref, generation: 'opening' })
  await started.promise
  try {
    assert.throws(() => reopened.grant(sample.id))
    // Same filename and length, different file. The first check already finished.
    const replacement = join(root, 'replacement.webm')
    await writeFile(replacement, Buffer.alloc(sample.bytes, 7))
    await rename(replacement, sample.path!)
  } finally {
    release.resolve()
  }
  const restored = await pending
  assert.ok(restored)
  assert.equal(restored[0].missing, true)
  assert.equal(restored[0].path, undefined)
  assert.throws(() => reopened.grant(sample.id))
  assert.equal(restored[1].path, slow.path)
  assert.equal(reopened.grant(slow.id).file.path, slow.path)
})

test('rechecking a changed file in the same window retires the old pick but keeps its draft label', async (t) => {
  const root = await folder(t)
  const files = new Files(root)
  const picked = await files.stage('original.wav', new ArrayBuffer(128))
  const grant = files.grant(picked.id)
  await truncate(picked.path!, 64)
  await assert.rejects(files.inspect(picked.path!), /changed/)
  const missing = await files.recover(grant)
  assert.equal(missing.missing, true)
  assert.equal(missing.path, undefined)
  assert.throws(() => files.grant(picked.id))
  assert.deepEqual(files.draftGrant(picked.id), grant)
  await assert.rejects(files.inspect(picked.path!), /Select/)
  const replacement = await files.pick(picked.path!)
  assert.equal((await files.inspect(replacement.path!)).size, 64)
})
