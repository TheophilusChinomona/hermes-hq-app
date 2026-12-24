import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Files } from '../electron/files'
import { extractFiles } from '../src/shared/messages'
import { humanPreview } from '../src/shared/conversationText'
import { liftClips } from '../src/shared/clips'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const bytes = (text = 'sample') => Uint8Array.from(Buffer.from(text)).buffer
async function setup(t: { after: (work: () => Promise<void>) => void }, answer: (method: string, name: string) => unknown) {
  const dir = await mkdtemp(join(tmpdir(), 'hq-clips-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const calls: string[] = []
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      const name = String(params.filename ?? params.name)
      calls.push(method + ' ' + name)
      return answer(method, name)
    },
  } as unknown as GatewayClient
  return { files: new Files(dir), client, calls }
}

test('a clip goes to the model itself and other files keep their reference', async (t) => {
  const { files, client, calls } = await setup(t, (method, name) =>
    method === 'media.attach_bytes'
      ? { attached: true, kind: 'video', path: '/home/bot/cache/images/' + name, mime: 'video/mp4' }
      : { attached: true, ref_text: '@file:' + name })
  const sent = await files.attach(client, 'chat', [await files.stage('walk.mp4', bytes()), await files.stage('note.txt', bytes())])
  assert.deepEqual(sent.images, [{ path: '/home/bot/cache/images/walk.mp4', mime: 'video/mp4' }])
  assert.deepEqual(sent.refs, ['@file:note.txt'])
  assert.deepEqual(calls, ['media.attach_bytes walk.mp4', 'file.attach note.txt'])
})

test('an older gateway gets the clip as a file, and is asked only once', async (t) => {
  const { files, client, calls } = await setup(t, (method, name) => {
    if (method === 'media.attach_bytes') throw new JsonRpcGatewayError('unknown method', { code: -32601 })
    return { attached: true, ref_text: '@file:' + name }
  })
  const sent = await files.attach(client, 'chat', [await files.stage('one.mp3', bytes()), await files.stage('two.mp3', bytes())])
  assert.deepEqual(sent.refs, ['@file:one.mp3', '@file:two.mp3'])
  assert.deepEqual(calls, ['media.attach_bytes one.mp3', 'file.attach one.mp3', 'file.attach two.mp3'])
})

test('a lost connection never sends the clip a second way', async (t) => {
  const { files, client, calls } = await setup(t, () => { throw new Error('connection closed') })
  await assert.rejects(files.attach(client, 'chat', [await files.stage('one.mp3', bytes())]), /closed/)
  assert.deepEqual(calls, ['media.attach_bytes one.mp3'])
})

test('no more than ten pictures and clips go together', async (t) => {
  const { files, client, calls } = await setup(t, (method, name) =>
    method === 'file.attach' ? { attached: true, ref_text: '@file:' + name } : { attached: true, path: '/clips/' + name, mime: 'audio/mpeg' })
  const clips = await Promise.all(Array.from({ length: 11 }, (_, i) => files.stage('clip' + i + '.mp3', bytes())))
  const sent = await files.attach(client, 'chat', [...clips, await files.stage('tree.png', bytes())])
  assert.equal(sent.images.length, 10)
  assert.equal(sent.refs.length, 2)
  assert.equal(calls.length, 12)
})

test('saved clip notes become files and never show as words', () => {
  const stored = [
    'What happens here?', '',
    '[Video attached at: /home/bot/a walk.mp4 | 8m00s]',
    '[Video frames from a walk.mp4: 1 per second]', '[screenshot]', '[screenshot detail=low]',
    '[audio omitted: not kept in saved history]',
  ].join('\n')
  const { text, files } = extractFiles(stored, true)
  assert.equal(text, 'What happens here?')
  assert.deepEqual(files.map((f) => [f.path, f.mime]), [['/home/bot/a walk.mp4', 'video/mp4']])
  assert.equal(humanPreview(stored), 'What happens here?')
  assert.deepEqual(extractFiles("What's in this attachment?\n\n[Audio attached at: /home/bot/bell.mp3 | 3.1s]", true).text, '')
  assert.equal(extractFiles("Listen\n[The user attached an audio file at: /home/bot/bell.mp3]", true).files.length, 1)
  assert.equal(extractFiles("[The user sent a video attachment: 'x.mov'. It is saved at: /home/bot/x.mov. Its content is not inlined here. Use a tool.]", true).files[0].name, 'x.mov')
  const quoted = 'Example\n```\n[Audio attached at: /home/bot/bell.mp3 | 3.1s]\n```'
  assert.equal(liftClips(quoted), quoted)
  assert.equal(liftClips('Is anything attached at: the door?'), 'Is anything attached at: the door?')
})
