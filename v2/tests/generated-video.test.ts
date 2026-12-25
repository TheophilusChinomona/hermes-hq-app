import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { MediaStreams } from '../electron/mediaStreams'
import { WebVideos } from '../electron/webVideo'
import { displayExtras } from '../src/shared/changedFiles'
import { cardsFor } from '../src/shared/chatCards'
import { chunks } from '../src/shared/chat-steps'
import { generatedSource, generatedVideo } from '../src/shared/generatedVideo'
import { attachmentOf } from '../src/shared/messages'
import type { Message } from '../src/shared/types'

const link = 'https://media.example.org/files/oak.mp4'
const call: Message = {
  id: 'tool', role: 'tool', run: 'one', name: 'video_generate', time: 1, text: 'Video',
  args: '{"prompt":"An oak in the wind","aspect_ratio":"9:16"}',
  result: JSON.stringify({ success: true, video: link, model: 'fal-ai/sample/video', aspect_ratio: '9:16', duration: 8 }),
}
const answer: Message = { id: 'answer', role: 'assistant', run: 'one', time: 2, text: 'Here it is.\n[Oak](' + link + ')', files: [] }

test('a made video is one card, and the reply does not repeat its link', () => {
  const [card] = cardsFor(call)
  assert.equal(card.kind, 'video')
  assert.equal(card.link, link)
  assert.equal(card.body, 'An oak in the wind')
  assert.deepEqual(card.details, ['8 s · sample/video'])
  assert.equal(card.video?.aspect, 9 / 16)
  const { groups } = chunks([call, answer], true)
  assert.equal(groups.length, 2)
  assert.equal(groups[1].message?.text, 'Here it is.')
})

test('a saved video opens as a file and only that file is granted', () => {
  const path = '/home/bot/videos/oak.mp4'
  const row = { ...call, result: JSON.stringify({ success: true, video: path }) }
  assert.equal(generatedSource(row), path)
  for (const [video, kept] of [['C:\\Users\\me\\oak.mp4', true], ['C:\\Users\\..\\oak.mp4', false], ['\\\\host\\oak.mp4', false]] as const)
    assert.equal(generatedSource({ ...call, result: JSON.stringify({ success: true, video }) }), kept ? video : undefined)
  assert.equal(cardsFor(row)[0].link, undefined)
  assert.deepEqual(displayExtras('video_generate', { result: { success: true, video: path } }), { imagePath: path })
  assert.equal(attachmentOf(path).mime, 'video/mp4')
})

test('running, failed and unsafe results', () => {
  assert.equal(cardsFor({ ...call, pending: true, result: undefined })[0].video?.pending, true)
  for (const result of [{ success: false, video: null, error: 'No credit' }, { video: 'http://media.example.org/a.mp4' },
    { video: '/home/../a.mp4' }, { video: '/home/bot/notes.txt' }, { video: 'https://me:pass@media.example.org/a.mp4' }])
    assert.equal(cardsFor({ ...call, result: JSON.stringify(result) }).length, 0)
  assert.equal(generatedVideo({ ...call, toolFailed: true }), undefined)
  assert.equal(generatedVideo({ name: 'read_file', result: { video: link } }), undefined)
})

const film = Buffer.from('0123456789')
function website(options: { ranges?: boolean; status?: number; type?: string; location?: string } = {}) {
  const asked: string[] = []
  const read = async (url: URL, range: string) => {
    asked.push(url.hostname + ' ' + range)
    if (options.location && asked.length === 1)
      return { status: 302, headers: { location: options.location }, body: Readable.from([]) }
    const status = options.status ?? (options.ranges === false ? 200 : 206)
    const [, from, to] = /bytes=(\d+)-(\d*)/.exec(range)!
    const body = status === 206 ? film.subarray(Number(from), to ? Number(to) + 1 : undefined) : film
    return {
      status, body: Readable.from([body]),
      headers: { 'content-type': options.type ?? 'video/mp4', 'content-length': String(body.length), 'content-range': status === 206 ? `bytes ${from}-${to || 9}/10` : undefined },
    }
  }
  return { asked, read }
}

test('a linked video plays through the app, with or without seeking on its website', async () => {
  for (const ranges of [true, false]) {
    const streams = new MediaStreams()
    const preview = await new WebVideos(streams, website({ ranges }).read).open(link)
    assert.equal(preview.type, 'video')
    assert.equal(preview.size, 10)
    const part = await streams.serve(new Request(preview.data!, { headers: { Range: 'bytes=3-6' } }))
    assert.equal(part.status, 206)
    assert.equal(await part.text(), '3456')
  }
})

test('expired links, web pages and private addresses are refused plainly', async () => {
  const open = (options: Parameters<typeof website>[0], url = link) => new WebVideos(new MediaStreams(), website(options).read).open(url)
  await assert.rejects(open({ status: 404 }), /expired/)
  await assert.rejects(open({ type: 'text/html' }), /did not return a video/)
  await assert.rejects(open({ location: 'https://studio.local/a.mp4' }), /not a public/)
  await assert.rejects(open({}, 'https://192.168.0.9/a.mp4'), /not a public/)
  await assert.rejects(open({}, 'http://media.example.org/a.mp4'), /not a public/)
})

test('saving keeps a whole file or nothing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-video-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const videos = new WebVideos(new MediaStreams(), website().read)
  assert.equal(await videos.save(link, async () => undefined), false)
  assert.equal(await videos.save(link, async (name) => join(dir, name)), true)
  assert.equal(await readFile(join(dir, 'oak.mp4'), 'utf8'), '0123456789')
  let calls = 0
  const cut = new WebVideos(new MediaStreams(), async (url, range) => {
    const hop = await website().read(url, range)
    return calls++ ? { ...hop, body: Readable.from([film.subarray(0, 4)]) } : hop
  })
  await assert.rejects(cut.save(link, async () => join(dir, 'cut.mp4')), /did not finish/)
  assert.deepEqual(await readdir(dir), ['oak.mp4'])
})
