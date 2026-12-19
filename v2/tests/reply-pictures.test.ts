import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ReplyPictures } from '../src/replyPictures'

const picture = (url: string) => ({ url, width: 1280, height: 800 })
test('delivered picture cache bounds encoded bytes and entry count without pinning large files', async () => {
  const cache = new ReplyPictures()
  const epoch = cache.snapshot()
  const bytes = 16 * 1024 * 1024 // 12 MiB expanded to base64
  for (let i = 0; i < 24; i++) {
    await cache.read(String(i), epoch, async () => picture('x'.repeat(bytes)))
  }
  const retained = () => Array.from({ length: 24 }, (_, i) => cache.peek(String(i))?.url.length || 0)
  assert.equal(retained().reduce((x, y) => x + y), 32 * 1024 * 1024)
  assert.equal(cache.peek('23')?.url.length, bytes)
  const small = new ReplyPictures(30)
  for (let i = 0; i < 25; i++) await small.read(String(i), 0, async () => picture('x'))
  assert.equal(small.peek('0'), undefined)
  assert.deepEqual(await small.read('large', 0, async () => picture('y'.repeat(31))), picture('y'.repeat(31)))
  assert.equal(small.peek('large'), undefined)
  assert.ok(small.peek('24'))
})

test('sign-out drops running and queued reads without poisoning same-name replacements', async () => {
  const cache = new ReplyPictures()
  let release!: () => void
  const hold = new Promise<void>((r) => { release = r })
  let reads = 0
  const load = async () => { reads++; await hold; return picture('old') }
  const old = ['same', 'same', 'other', 'queued'].map((key) => cache.read(key, 0, load))
  assert.equal(reads, 2)
  cache.clear()
  const fresh = cache.read('same', cache.snapshot(), async () => picture('new'))
  release()
  assert.deepEqual(await Promise.all(old), Array(4).fill(undefined))
  assert.deepEqual(await fresh, picture('new'))
  assert.equal(reads, 2)
  assert.equal(cache.peek('same')?.url, 'new')
  assert.equal(await cache.read('same', 0, load), undefined)
  assert.equal(await cache.read('bad', 1, async () => { throw Error('invalid') }), undefined)
  assert.deepEqual(await cache.read('bad', 1, async () => picture('retry')), picture('retry'))
})

test('a queued remount inherits the read and abandoned chips never reach the gateway', async () => {
  const cache = new ReplyPictures()
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  const busy = ['one', 'two'].map((key) => cache.read(key, 0, async () => { await wait; return picture(key) }))
  let mounted = true
  let reads = 0
  const load = async () => { reads++; return picture('new') }
  const original = cache.read('shared', 0, load, () => mounted)
  const orphan = cache.read('gone', 0, load, () => mounted)
  mounted = false
  const replacement = cache.read('shared', 0, load)
  assert.equal(reads, 0)
  release()
  await Promise.all(busy)
  assert.deepEqual(await replacement, picture('new'))
  assert.equal(await replacement, await original)
  assert.equal(await orphan, undefined)
  assert.equal(reads, 1)
})
