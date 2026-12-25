import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  ArtifactThumbnails,
  pageLimit,
  pictureLimit,
  reasonablePicture,
  type ThumbnailDeps,
} from '../electron/artifactThumbnails'
import { ThumbQueue } from '../src/artifactThumbs'

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s).map((b) => b ^ 90) as Buffer,
  decryptString: (b: Buffer) => Buffer.from(b.map((v) => v ^ 90)).toString(),
}
async function setup(t: { after: (f: () => unknown) => void }, more: Partial<ThumbnailDeps> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hq-thumbs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const reads: string[] = []
  const state = { stamp: '1', size: 4, error: '', bytes: Buffer.from('oak!') }
  const make = () =>
    new ArtifactThumbnails({
      root,
      cipher,
      owner: (p) => (p === 'otto' ? 'home' : undefined),
      limit: () => 100 * 1024 * 1024,
      shrink: (data) => ({ data, mime: 'image/png' }),
      open: async (ref) => {
        if (state.error) throw Error(state.error)
        return {
          size: state.size,
          stamp: state.stamp,
          read: async () => {
            reads.push(ref.path)
            return state.bytes
          },
        }
      },
      ...more,
    })
  return { root, reads, state, make }
}
const ref = (path: string, profile = 'otto') => ({ profile, sid: 's1', path })

test('a preview is read once, kept sealed on disk and read again when the file changes', async (t) => {
  const { root, reads, state, make } = await setup(t)
  const url = 'data:image/png;base64,' + Buffer.from('oak!').toString('base64')
  const first = make()
  const [a, b] = await Promise.all([first.get(ref('/a/oak.png')), first.get(ref('/a/oak.png'))])
  assert.deepEqual(
    [a, b],
    [
      { type: 'image', data: url },
      { type: 'image', data: url },
    ],
  )
  assert.deepEqual(await make().get(ref('/a/oak.png')), { type: 'image', data: url })
  assert.equal(reads.length, 1)
  const [name] = await readdir(root)
  assert.ok(!(await readFile(join(root, name))).includes('image'))
  state.error = 'network error'
  assert.deepEqual(await make().get(ref('/a/oak.png')), { type: 'image', data: url })
  // A file this account may no longer read does not come back from the cache.
  state.error = 'Choose this file from the original Bot again.'
  assert.equal(await make().get(ref('/a/oak.png')), undefined)
  state.error = ''
  state.stamp = '2'
  await make().get(ref('/a/oak.png'))
  assert.equal(reads.length, 2)
})
test('size, type and owner are checked before anything is read', async (t) => {
  const { reads, state, make } = await setup(t)
  state.size = pictureLimit + 1
  assert.equal(await make().get(ref('/a/big.png')), undefined)
  state.size = pageLimit + 1
  assert.equal(await make().get(ref('/a/big.html')), undefined)
  state.size = 4
  for (const bad of [
    ref('/a/notes.txt'),
    ref('/a/logo.svg'),
    ref('/a/oak.png', 'wren'),
    { profile: 'otto' },
    null,
  ])
    assert.equal(await make().get(bad as never), undefined)
  assert.deepEqual(reads, [])
  assert.deepEqual(await make().get(ref('/a/plan.html')), { type: 'page', data: 'oak!' })
})
test('a picture that would unpack too large is refused', () => {
  const png = Buffer.alloc(24)
  png.write('\x89PNG', 0, 'latin1')
  png.writeUInt32BE(400, 16)
  png.writeUInt32BE(300, 20)
  assert.ok(reasonablePicture(png))
  png.writeUInt32BE(90_000, 16)
  png.writeUInt32BE(90_000, 20)
  assert.ok(!reasonablePicture(png))
  assert.ok(reasonablePicture(Buffer.from('any')))
})
test('the list reads four at a time, newest first, and drops rows that left', async () => {
  const order: string[] = []
  const finish: (() => void)[] = []
  const queue = new ThumbQueue((r) => {
    order.push(r.path)
    return new Promise((resolve) => finish.push(() => resolve({ type: 'image', data: r.path })))
  })
  const owner = {}
  const wants = [1, 2, 3, 4, 5, 6, 7].map((n) => queue.want('k' + n, ref('/' + n), owner))
  queue.drop('k2', owner)
  await Promise.resolve()
  assert.deepEqual(order, ['/7', '/6', '/5', '/4'])
  assert.equal(await wants[1], undefined)
  finish.splice(0).forEach((done) => done())
  await wants[6]
  await new Promise((done) => setTimeout(done))
  assert.deepEqual(order.slice(4), ['/3', '/1'])
  assert.deepEqual(queue.peek('k7'), { type: 'image', data: '/7' })
  assert.equal(queue.peek('k2'), undefined)
  queue.clear()
  assert.equal(queue.peek('k7'), undefined)
  finish.forEach((done) => done())
  await Promise.all([wants[0], wants[2]])
  // An answer from before a refresh is not kept.
  assert.equal(queue.peek('k1'), undefined)
})
test('a picture that is gone says so, and is looked for again', async (t) => {
  const missing = Object.assign(Error('no such file'), { code: 'ENOENT' })
  const { make } = await setup(t, {
    open: async () => {
      throw missing
    },
  })
  assert.deepEqual(await make().get(ref('/a/oak.png')), { type: 'missing', data: '' })
  assert.equal(await make().get(ref('/a/plan.html')), undefined)
  let reads = 0
  const queue = new ThumbQueue(async () => (reads++, { type: 'missing', data: '' }))
  await queue.want('oak', ref('/a/oak.png'), {})
  assert.equal(queue.peek('oak'), undefined)
  await queue.want('oak', ref('/a/oak.png'), {})
  assert.equal(reads, 2)
})
