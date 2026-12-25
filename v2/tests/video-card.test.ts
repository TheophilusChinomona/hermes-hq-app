import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { VideoPosters } from '../electron/videoPosters'
import {
  posterMoment,
  posterSize,
  uprightVideo,
  videoDetail,
  videoFacts,
  videoRefusal,
  videoSize,
  videoTime,
} from '../src/shared/videoCard'

const poster = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='

test('a video card words its length and size as the phone does', () => {
  assert.deepEqual([45, 128, 3912, 0.4, NaN].map(videoTime), ['0:45', '2:08', '1:05:12', '0:00', '0:00'])
  assert.deepEqual([800, 42_300, 4_200_000, 999_960_000, 1_250_000_000].map(videoSize), [
    '800 bytes',
    '42 KB',
    '4.2 MB',
    '1 GB',
    '1.25 GB',
  ])
  assert.equal(videoDetail('demo.mp4', { duration: 45, bytes: 4_200_000 }), 'MP4 · 0:45 · 4.2 MB')
  assert.equal(videoDetail('demo.mov'), 'MOV')
  assert.equal(videoDetail('clip'), 'Video')
})

test('the poster skips a black first frame and stays small', () => {
  assert.deepEqual(
    [60, 3, 0.1, Infinity].map(posterMoment).map((n) => +n.toFixed(2)),
    [0.5, 0.3, 0, 0],
  )
  assert.deepEqual(posterSize(1920, 1080), { width: 960, height: 540 })
  assert.deepEqual(posterSize(192, 108), { width: 192, height: 108 })
  assert.equal(uprightVideo({ width: 1080, height: 1920 }), true)
  assert.equal(uprightVideo({ width: 1920, height: 1080 }), false)
})

test('a refused video says why, and anything else can be tried again', () => {
  assert.equal(
    videoRefusal('This account cannot access this service.'),
    'Video · your gateway keeps this file private',
  )
  assert.equal(
    videoRefusal('This service is unavailable for the selected Bot.'),
    'Video · not on your gateway',
  )
  assert.equal(
    videoRefusal("ENOENT: no such file or directory, realpath '/Users/me/demo.mp4'"),
    'Video · not on your gateway',
  )
  assert.equal(videoRefusal('The gateway is offline. Reconnect or try again shortly.'), undefined)
})

test('only a small JPEG and sensible numbers count as facts', () => {
  assert.deepEqual(videoFacts({ poster, duration: 4, width: 192, height: 108, bytes: 900, extra: 1 }), {
    poster,
    duration: 4,
    width: 192,
    height: 108,
    bytes: 900,
  })
  assert.equal(videoFacts({ poster: 'https://example.com/a.jpg', width: 3 }), undefined)
  assert.equal(videoFacts({ poster: 'data:image/svg+xml;base64,PHN2Zz4=' }), undefined)
  assert.equal(videoFacts({ poster: poster + '" onerror="x' }), undefined)
  assert.equal(videoFacts({ poster: 'data:image/jpeg;base64,/9j/' + 'A'.repeat(1_600_000) }), undefined)
  assert.equal(videoFacts({ duration: Infinity }), undefined)
  assert.equal(videoFacts(null), undefined)
  assert.deepEqual(videoFacts({ duration: 4, width: -1, height: 1.5 }), {
    poster: undefined,
    duration: 4,
    width: undefined,
    height: undefined,
    bytes: undefined,
  })
})

test('posters are sealed for one account and chat, and only for a file the chat named', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hq-posters-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let owner: string | undefined = 'first'
  const flip = (data: Buffer) => Buffer.from(data.map((byte) => byte ^ 0x5a))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => flip(Buffer.from(text)),
    decryptString: (data: Buffer) => flip(data).toString(),
  }
  const make = () =>
    new VideoPosters({
      root,
      cipher,
      owner: () => owner,
      known: ({ path }) => {
        if (path !== '/Users/me/demo.mp4') throw Error('Unknown file')
      },
    })
  const ref = { profile: 'otto', sid: 'chat-1', path: '/Users/me/demo.mp4' }
  const posters = make()
  assert.equal(await posters.apply({ ref }), undefined)
  await assert.rejects(
    posters.apply({ ref: { ...ref, path: '/Users/me/other.mp4' }, save: { poster } }),
    /Unknown file/,
  )
  assert.deepEqual(await readdir(root), [])
  await posters.apply({ ref, save: { poster, duration: 4 } })
  const [name] = await readdir(root)
  assert.ok(!(await readFile(join(root, name))).includes('jpeg'))
  assert.equal((await make().apply({ ref }))?.poster, poster)
  assert.equal(await make().apply({ ref: { ...ref, sid: 'chat-2' } }), undefined)
  assert.equal(await make().apply({ ref: { ...ref, path: 7 as unknown as string } }), undefined)
  owner = 'second'
  assert.equal(await posters.apply({ ref }), undefined)
  owner = undefined
  assert.equal(await posters.apply({ ref }), undefined)
})

test('the oldest posters go once eighty are kept', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hq-posters-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  }
  const posters = new VideoPosters({ root, cipher, owner: () => 'me', known: () => {} })
  for (let i = 0; i < 83; i++)
    await posters.apply({
      ref: { profile: 'otto', sid: 'chat-1', path: '/Users/me/' + i + '.mp4' },
      save: { duration: 4 },
    })
  assert.equal((await readdir(root)).length, 80)
})
