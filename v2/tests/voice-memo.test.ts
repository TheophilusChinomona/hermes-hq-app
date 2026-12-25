import { windows } from './support/platform'
import test from 'node:test'
import assert from 'node:assert/strict'
import { maxChatFiles } from '../src/shared/attachmentLimit'
import { mkdtemp, rm, realpath, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { Thread, Message, HostInfo } from '../src/shared/types'
import { addWordFix, fixDictation, stopTalk, talkQuestion } from '../src/shared/talk'
import { memoMessage, spokenWords } from '../electron/claw/voiceMemo'
import { openClawOperations } from '../electron/openClawAccount'
import { canRecord, canUseMicrophone, transcribesOnGateway, voiceWords } from '../src/shared/availability'
import { allowsRead } from '../src/shared/readOnly'
import { extractFiles } from '../src/shared/messages'
import { publicRows } from '../src/shared/continuity'
import { lastShownMessage } from '../src/shared/chatPreview'
import { shareMessage, transcript } from '../src/shared/transcript'
import {
  canSendMemo,
  canSendWithMemo,
  maxMemoSeconds,
  memoRate,
  memoDuration,
  memoGesture,
  memoRelease,
  memoAsText,
  memoFallback,
  memoWords,
  messageWords,
  memoReference,
  noSpeech,
  missingWords,
  offWords,
  parseMemo,
  peaks,
  readWave,
  wav,
} from '../src/shared/voiceMemo'
import { Files } from '../electron/files'
import { gatewaySpeech, gatewayTranscript, memoMeta, speechAvailability } from '../electron/speech'
import { GatewayHttpError } from '../electron/gatewayHttp'

test('Talk can read only one current, ordinary question in its original chat', () => {
  const q = { id: 'a', type: 'clarify' as const, title: 'Which day?', generation: 1 }
  const owner = { sid: 's', prompts: [q] } as Thread
  assert.equal(talkQuestion(owner, 100), q)
  for (const type of ['approval', 'connection', 'secret', 'sudo'] as const)
    assert.equal(talkQuestion({ ...owner, prompts: [{ ...q, type }] }), undefined)
  for (const blocked of [
    { site: 'example.invalid' },
    { protectedKind: 'code' as const },
    { questions: [] },
    { multi: true },
    { targets: [] },
    { expiresAt: 100 },
    { minimized: true },
  ])
    assert.equal(talkQuestion({ ...owner, prompts: [{ ...q, ...blocked }] }, 100), undefined)
  for (const blocked of [
    { sid: undefined },
    { promptDisconnected: true },
    { cachedAt: 12 },
    { loading: true },
    { prompts: [q, q] },
  ])
    assert.equal(talkQuestion({ ...owner, ...blocked }), undefined)
})

test('memo recording uses bounded mono PCM that can be reopened on another client', () => {
  const sound = Float32Array.from([-2, -0.25, 0, 0.5, 2])
  assert.deepEqual(peaks(sound, 5), [100, 25, 0, 50, 100])
  const bytes = wav(sound)
  assert.deepEqual(Array.from(new Int16Array(bytes, 44)), [-32768, -8192, 0, 16384, 32767])
  assert.equal(readWave(bytes), 5 / memoRate)
  assert.equal(memoDuration(600), '10:00')
  assert.equal(memoDuration(-2), '0:00')
  assert.equal(readWave(wav(new Float32Array(memoRate * maxMemoSeconds))), 600)
  assert.throws(() => wav(new Float32Array(memoRate * maxMemoSeconds + 1)))
  assert.throws(() => wav(new Float32Array(0)))
  for (const offset of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const invalid = bytes.slice(0)
    new Uint8Array(invalid)[offset] ^= 1
    assert.throws(() => readWave(invalid))
  }
  for (const wave of [[-1], [NaN], [0.1], [101], Array(49).fill(0)])
    assert.throws(() => memoMeta(bytes, wave, 'hello'))
  assert.throws(() => readWave(bytes.slice(0, -1)))
  assert.throws(() => readWave(new ArrayBuffer(2)))
})
test('cancel wins a diagonal gesture, quick taps lock, long holds respect review and draft state', () => {
  assert.equal(memoGesture(300, -105, -90), 'cancel')
  assert.equal(memoGesture(520, -119, -72), 'lock')
  assert.equal(memoGesture(520, -120, 0), 'cancel')
  assert.equal(memoGesture(520, -119, -71), 'hold')
  assert.equal(memoRelease('hold', 999, true), 'locked')
  assert.equal(memoRelease('hold', 1000, true), 'send')
  assert.equal(memoRelease('hold', 1000, false), 'review')
  assert.equal(memoRelease('lock', 1200, true), 'locked')
  assert.equal(memoRelease('cancel', 1200, true), 'discard')
  const clean = { draft: '', files: [], prompts: [], queued: [] } as unknown as Thread
  assert.ok(canSendMemo(clean, true))
  assert.ok(!canSendMemo(clean, false))
  assert.ok(!canSendMemo(undefined, true))
  for (const name of [
    'draft',
    'quoted',
    'running',
    'loading',
    'submitting',
    'readonly',
    'branch',
    'cachedAt',
    'error',
    'held',
    'links',
    'files',
    'prompts',
    'queued',
  ])
    assert.ok(!canSendMemo({ ...clean, [name]: ['unresolved'] }, true), name)
})
test('a memo can wait behind a running reply, but never behind an unanswered or uncertain one', () => {
  const busy = { draft: '', files: [], prompts: [], queued: [{}], running: true, held: true, rows: [{ delivery: 'queued' }] } as unknown as Thread
  assert.equal(canSendMemo(busy, true), false)
  assert.equal(canSendMemo(busy, true, true), true)
  for (const change of [{ draft: 'Words' }, { prompts: [{}] }, { submitting: true }, { readonly: 'No' }, { rows: [{ delivery: 'unknown' }] }])
    assert.equal(canSendMemo({ ...busy, ...change } as unknown as Thread, true, true), false)
  assert.equal(canSendMemo(busy, false, true), false)
})
test('a memo takes typed words, files, links and a quote along, but never a command, a second memo or a busy chat', () => {
  const file = { id: 'one', name: 'samples.txt', path: '/files/samples.txt', bytes: 3, mime: 'text/plain' }
  const clean = { draft: '', files: [], prompts: [], queued: [] } as unknown as Thread
  const written = { ...clean, draft: 'Compare these.', files: [file], links: ['https://example.com'], quoted: { text: 'Which one?' } } as unknown as Thread
  assert.ok(canSendWithMemo(clean, true))
  assert.ok(canSendWithMemo(written, true))
  assert.ok(!canSendWithMemo(written, false))
  assert.ok(!canSendWithMemo(undefined, true))
  assert.ok(!canSendWithMemo({ ...written, draft: ' /status' }, true))
  assert.ok(!canSendWithMemo({ ...written, files: [{ ...file, memo: { transcript: 'Hi' } }] }, true))
  assert.ok(!canSendWithMemo({ ...written, files: [{ ...file, missing: true }] }, true))
  assert.ok(!canSendWithMemo({ ...written, files: Array(maxChatFiles).fill(file) }, true))
  for (const name of ['running', 'loading', 'submitting', 'readonly', 'cachedAt', 'error', 'held', 'prompts', 'queued'])
    assert.ok(!canSendWithMemo({ ...written, [name]: ['unresolved'] }, true), name)
})
test('a sent memo reads as text in chat, previews and offline copies without losing the original or other files', () => {
  const wire = memoReference('/files/voice-memo-3.m4a', 'Bring the oak sample.') + '\n\n@file:/files/music.wav\nOn Friday.'
  const row: Message = { id: 'row:3', role: 'user', time: 1, ...extractFiles(wire, true) }
  const original = structuredClone(row)
  const cached = publicRows([row])
  for (const shown of [memoAsText(row), cached[0], publicRows(cached)[0], lastShownMessage([row], true)!]) {
    assert.equal(shown.isVoiceMemo, true)
    assert.equal(shown.text, 'Bring the oak sample.\n\nOn Friday.')
    assert.deepEqual(shown.files?.map((file) => file.name), ['music.wav'])
    assert.doesNotMatch(JSON.stringify(shown), /voice-memo|MEDIA:/)
  }
  assert.deepEqual(row, original)
  const typed = { ...row, files: row.files?.filter((file) => !file.memo) }
  assert.equal(memoAsText(typed).isVoiceMemo, undefined)
  assert.equal(publicRows([typed])[0].isVoiceMemo, undefined)
  const reply = { ...row, role: 'assistant' as const }
  assert.equal(memoAsText(reply), reply)
  for (const marker of [missingWords, offWords]) {
    const caption = extractFiles(memoReference('/files/voice-memo.wav', marker) + '\nJust my caption.', true)
    assert.equal(memoAsText({ ...row, ...caption }).text, 'Just my caption.')
  }
})

test('copy, share and export keep memo words and caption without the transport path', () => {
  for (const path of [
    '/private/mock/files/voice-memo-3.m4a',
    'C:\\My Files\\recording.wav',
    '/home/fixture/test.CAF',
  ]) {
    const body =
      memoReference(path, '  A\r\nsecond\toption\u2028from test@example.org  ') + '\r\n\r\nThe caption'
    const words = 'A second option from test@example.org'
    assert.deepEqual(parseMemo(body), { path, transcript: words, rest: 'The caption' })
    const message: Message = { id: '1', role: 'user', time: 1, ...extractFiles(body, true) }
    assert.equal(messageWords(message), words + '\n\nThe caption')
    assert.ok(!extractFiles(body, false).files?.some((f) => f.memo))
    for (const value of [
      shareMessage(message, true),
      ...(['json', 'md', 'html'] as const).map((format) =>
        transcript([message], 'Demo', { format, redact: true }),
      ),
    ]) {
      assert.match(value, /A second option from \[email\]/)
      assert.match(value, /The caption/)
      assert.doesNotMatch(value, /MEDIA:|@example|private|My Files|\/home\//)
    }
  }
  const path = '/files/voice-memo.wav'
  for (const marker of [offWords, missingWords]) {
    const row = extractFiles(memoReference(path, marker), true)
    assert.equal(messageWords({ role: 'user', ...row }), 'Voice memo (no transcript)')
  }
  assert.equal(parseMemo(memoReference(path, ''))?.transcript, noSpeech)
  assert.equal(memoWords('x'.repeat(40001)).length, 40000)
  assert.equal(parseMemo('MEDIA:"/files/voice-memo-4.m4a"')?.transcript, '')
  for (const bad of [
    'memo.wav',
    'https://example.com/a.mp3',
    '/etc/passwd',
    '/tmp/../test.wav',
    '/tmp/no"te.wav',
    '/tmp/no\nte.wav',
    '/a.wav/../b.mp3',
    '/tmp/dir\\test.wav',
  ]) {
    assert.throws(() => memoReference(bad, 'a'))
    assert.equal(parseMemo('MEDIA:"' + bad + '"\nVoice memo transcript: hello'), undefined)
  }
})
test('recording and gateway speech require write access and remote consent', () => {
  const local = {} as HostInfo
  const remote = { gatewayName: 'Office' } as HostInfo
  assert.ok(canRecord(local))
  assert.equal(canRecord(undefined, true), false)
  assert.equal(canRecord(remote), false)
  assert.ok(canRecord(remote, true))
  for (const host of [remote, local]) assert.equal(canRecord({ ...host, readOnly: true }, true), false)
  for (const op of ['stageMemo', 'transcribe', 'speechClip'] as const) assert.equal(allowsRead(op, {}), false)
  for (const op of ['memoAudio', 'speechStatus'] as const) assert.equal(allowsRead(op, {}), true)
})
test('OpenClaw chats record only with recognition on this Mac', () => {
  const claw = { gatewayName: 'Studio', engine: 'openclaw', platform: 'darwin' } as HostInfo
  // A choice made for a Hermes gateway can never send sound to a service here.
  for (const prefs of [{}, { recognition: 'gateway', gatewayTranscription: true }, { recognition: 'clip' }] as const) {
    assert.equal(voiceWords(claw, prefs), 'mac')
    assert.equal(transcribesOnGateway(claw, prefs), false)
    assert.equal(canUseMicrophone(claw, prefs), true)
    assert.equal(canUseMicrophone({ ...claw, readOnly: true }, prefs), false)
    assert.equal(canUseMicrophone({ ...claw, platform: 'linux' }, prefs), false)
  }
  const hermes = { ...claw, engine: undefined } as HostInfo
  assert.equal(canUseMicrophone(hermes, {}), false)
  assert.equal(voiceWords(hermes, { recognition: 'gateway', gatewayTranscription: true }), 'gateway')
  assert.equal(transcribesOnGateway(hermes, { gatewayTranscription: true }), true)
  for (const op of ['stageMemo', 'liveWords', 'languageModel'] as const) assert.ok(openClawOperations.has(op))
  for (const op of ['transcribe', 'speechClip', 'liveVoice'] as const) assert.equal(openClawOperations.has(op), false)
})
test('an OpenClaw memo leads with the words, then the caption', () => {
  const memo = (transcript: string) => ({ memo: { transcript, seconds: 2 } })
  assert.equal(memoMessage([memo('Print the blue proof')], ' By Friday '), 'Print the blue proof\n\nBy Friday')
  for (const none of ['', noSpeech, missingWords, offWords]) {
    assert.equal(spokenWords(memo(none)), '')
    assert.equal(memoMessage([memo(none)], ''), memoFallback)
    assert.equal(memoMessage([memo(none)], 'Caption'), 'Caption')
  }
  assert.equal(memoMessage([{}], 'Only a file'), 'Only a file')
})
test('speech requests stay on the selected profile and reject invalid transfers', async () => {
  const bytes = wav(new Float32Array(32))
  const text = await gatewayTranscript(
    async (req) => {
      assert.equal(req.path, '/api/audio/transcribe')
      assert.equal(req.profile, 'jasper')
      assert.equal(req.method, 'POST')
      assert.deepEqual(req.body, {
        mime_type: 'audio/wav',
        data_url: 'data:audio/wav;base64,' + Buffer.from(bytes).toString('base64'),
      })
      return { transcript: '  A memo  ' }
    },
    'jasper',
    bytes,
    'audio/wav',
  )
  assert.equal(text, 'A memo')
  const speak = { profile: 'jasper', text: 'Read this' }
  const playable = 'data:audio/mpeg;base64,YQ=='
  assert.equal(
    await gatewaySpeech(async (req) => {
      assert.equal(req.profile, speak.profile)
      assert.equal(req.path, '/api/audio/speak')
      assert.deepEqual(req.body, { text: speak.text })
      return { data_url: playable }
    }, speak),
    playable,
  )
  for (const url of [
    'https://example.com/a.wav',
    'data:text/html;base64,YQ==',
    'data:audio/mpeg;base64,',
    'data:audio/wav;base64,abc!',
  ])
    await assert.rejects(
      gatewaySpeech(async () => ({ data_url: url }), speak),
      /playable/,
    )
  await assert.rejects(
    gatewayTranscript(async () => assert.fail(), 'jasper', bytes, 'text/html'),
    /shorter/,
  )
  await assert.rejects(
    gatewayTranscript(async () => ({ ok: false, transcript: 'Denied' }), 'jasper', bytes, 'audio/wav'),
    /transcribe/,
  )
  assert.deepEqual(
    await speechAvailability(async (req) => {
      assert.equal(req.path, '/api/audio/voice-live/status')
      return {
        mode: 'voice',
        engines: { local: { available: true }, remote: { available: false }, 'bad id': { available: true } },
      }
    }, 'jasper'),
    {
      mode: 'voice',
      engines: [
        { id: 'local', available: true },
        { id: 'remote', available: false },
      ],
    },
  )
  assert.deepEqual(
    await speechAvailability(async () => ({
      ok: true,
      mode: 'chained',
      engines: { 'gpt-live': { available: true, reason: 'ignored' }, 'grok-live': { available: false, reason: ' no\n key ' } },
    }), 'jasper'),
    {
      mode: 'chained',
      known: true,
      engines: [{ id: 'gpt-live', available: true }, { id: 'grok-live', available: false, reason: 'no key' }],
    },
  )
  assert.deepEqual(await speechAvailability(async () => { throw new GatewayHttpError(404, 'Not found') }, 'jasper'), { mode: '', engines: [] })
  await assert.rejects(speechAvailability(async () => { throw new GatewayHttpError(503, 'Away') }, 'jasper'))
})

for (const remote of [true, false])
  test(
    (remote ? 'remote' : 'local') +
      ' memo retries use only the confirmed audio and session, retaining the private draft grant',
    async (t) => {
      const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-memo-')))
      t.after(() => rm(dir, { recursive: true, force: true }))
      const files = new Files(dir, remote)
      const bytes = wav(new Float32Array(1600))
      const draft = await files.memo(bytes, memoMeta(bytes, [22, 65], 'First draft'))
      if (!windows) assert.equal((await stat(draft.path!)).mode & 0o077, 0)
      const progress: string[] = []
      const reopened = new Files(dir, remote, (_id, _file, state) => progress.push(state))
      const saved = await reopened.recover(files.draftGrant(draft.id))
      assert.deepEqual(saved.memo, draft.memo)
      let count = 0
      const dest = '/data/profile/memos/voice-memo-2.wav'
      const client = {
        async request(method: string, body: Record<string, unknown>) {
          assert.equal(method, 'file.attach')
          assert.equal(body.name, 'voice-memo.wav')
          assert.equal(body.path, undefined)
          assert.equal(body.data_url, 'data:audio/wav;base64,' + Buffer.from(bytes).toString('base64'))
          return { attached: true, ref_text: '@file:/untrusted/path.wav', path: ++count === 1 ? 'bad' : dest }
        },
      } as unknown as GatewayClient
      const send = (sid = 'one', message = 'request', connection = client) =>
        reopened.attach(
          connection,
          sid,
          [{ ...saved, path: '/unexpected.wav', memo: { transcript: 'forged' } }],
          message,
        )
      await assert.rejects(send(), /location/)
      const expected = { images: [], refs: [], memo: memoReference(dest, 'First draft') }
      assert.deepEqual(await send(), expected)
      assert.deepEqual(await send(), expected)
      assert.equal(count, 2)
      assert.deepEqual(progress, ['uploading', 'failed', 'uploading', 'uploaded', 'uploaded'])
      await send('two')
      await send('one', 'request-two')
      await send('one', 'request', { ...client } as GatewayClient)
      assert.equal(count, 5)
      await writeFile(saved.path!, 'changed')
      await assert.rejects(send(), /changed/)
      assert.equal(count, 5)
      assert.ok((await new Files(dir).recover(files.draftGrant(draft.id))).missing)
    },
  )

test('dictation corrections use literal whole phrases once, newest spelling and longer matches first', () => {
  let fixes = addWordFix([], { heard: 'har miss', meant: 'Hermes' })
  fixes = addWordFix(fixes, { heard: 'HAR MISS', meant: 'Hermès' })
  fixes = addWordFix(fixes, { heard: 'har miss app', meant: 'HQ' })
  fixes = addWordFix(fixes, { heard: 'hq', meant: 'App' })
  fixes = addWordFix(fixes, { heard: 'c++', meant: '$&' })
  assert.equal(fixes.length, 4)
  assert.equal(
    fixDictation('Har Miss app and HAR MISS, C++! shar miss and HQ', fixes),
    'HQ and Hermès, $&! shar miss and App',
  )
  assert.equal(fixDictation('éhar miss app', fixes), 'éhar miss app')
  assert.equal(addWordFix(fixes, { heard: '', meant: 'yes' }), fixes)
})
test('Talk stop commands match the whole utterance and ignore punctuation', () => {
  for (const text of [
    'Hey Hermes, stop listening!',
    'Hermes, stop.',
    'ＯＫ…bye',
    'That’s all.',
    'Please stop',
  ])
    assert.ok(stopTalk(text), text)
  for (const text of [
    'Stop the job',
    'Please stop the job',
    'Okay, never mind the date',
    'Goodbye gifts',
    '',
  ])
    assert.ok(!stopTalk(text), text)
})

test('gateway recovery preserves sentence boundaries for local playback',async()=>{
 const {spokenParts}=await import('../src/shared/spokenParts')
 const words='Print this. Keep this sentence! Read the last part.'
 const result=spokenParts(words,true)
 assert.equal(result.slice(1).join(''),'Keep this sentence! Read the last part.')
 assert.deepEqual(spokenParts(words,false),[words])
})

test('legacy audio references keep captions even without a recorded filename or transcript', () => {
  assert.deepEqual(parseMemo('MEDIA:"/audio/Meeting.M4A"\r\n\r\nPlan'), {
    path: '/audio/Meeting.M4A', transcript: '', rest: 'Plan',
  })
  assert.equal(parseMemo('MEDIA:"/audio/note.pdf"'), undefined)
})
