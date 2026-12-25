import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bestVoice,
  manyLanguages,
  suggestsBetterVoice,
  voiceFor,
  voiceQuality,
  type LocalVoice,
} from '../src/shared/localVoices'
import { VoiceFallback } from '../src/shared/voiceFallback'
import { languageOptions } from '../src/shared/speechLanguages'
import {
  awakeHolds,
  factRows,
  reasonSentence,
  shownFact,
  soundSize,
  testStatusText,
  voiceReport,
  type DiagnosticFacts,
} from '../src/shared/voiceDiagnostics'
import { autoReadKey, readsAloud } from '../src/shared/voicePreferences'
import { textLanguage } from '../electron/textLanguage'
import { languageTags } from '../electron/speechLanguages'
import { elevenLabsVoices } from '../electron/elevenLabsVoices'

const voice = (name: string, lang: string, more: Partial<LocalVoice> = {}): LocalVoice => ({
  name,
  voiceURI: name,
  lang,
  default: false,
  localService: true,
  ...more,
})
const voices = [
  voice('Pine', 'en-US', { default: true }),
  voice('Maple (Enhanced)', 'en-GB'),
  voice('Bells', 'en-US'),
  voice('Olmo', 'es-MX'),
  voice('Encina (Premium)', 'es-ES'),
  voice('Cloud', 'fr-FR', { localService: false }),
]

test('a reply in another language is read by the best voice that speaks it', () => {
  const pick = (chosen: string, language?: string) => voiceFor(voices, chosen, language, ['en-US'])?.name
  assert.equal(pick('Maple (Enhanced)', 'en'), 'Maple (Enhanced)')
  assert.equal(pick('Maple (Enhanced)', 'es'), 'Encina (Premium)')
  assert.equal(pick('Olmo', 'es'), 'Olmo') // The chosen voice speaks it, so a better one never replaces it.
  assert.equal(pick('Olmo', 'en-US'), 'Maple (Enhanced)')
  assert.equal(pick('', 'en'), 'Pine') // The Mac's own voice reads the person's language.
  assert.equal(pick('Pine', undefined), 'Pine')
  assert.equal(pick('Pine', 'fr'), 'Pine') // A network voice never reads, and the usual one goes on.
  assert.equal(pick('Removed', 'ja'), 'Pine')
  assert.equal(voiceFor([voice('Plain', '')], 'Plain', 'es', ['en'])?.name, 'Plain')
  assert.equal(voiceFor([], '', 'es', ['en']), undefined)
  // A novelty voice named as the default gives way to a real one, but one that was picked stays.
  const odd = [voice('Albert', 'en-US', { default: true }), voice('Pine', 'en-US')]
  assert.equal(voiceFor(odd, '', undefined, ['en-US'])?.name, 'Pine')
  assert.equal(voiceFor(odd, 'Albert', undefined, ['en-US'])?.name, 'Albert')
})
test('voice quality, regions and novelty voices decide the best voice', () => {
  assert.deepEqual(voices.slice(0, 5).map(voiceQuality), [1, 2, 1, 1, 3])
  assert.equal(voiceQuality(voice('Ava', 'en-US', { voiceURI: 'com.example.voice.premium.en-US.Ava' })), 3)
  assert.equal(bestVoice([voice('Bells', 'en-US')], 'en', []), undefined)
  assert.equal(bestVoice([voice('A', 'en-GB'), voice('B', 'en-AU')], 'en', ['en-AU'])?.name, 'B')
  // The language's own region breaks a tie: Brazil for Portuguese, and the script decides for Chinese.
  const regions = [voice('Ana', 'pt-PT'), voice('Luz', 'pt-BR'), voice('Lin', 'zh-TW'), voice('Mei', 'zh-CN')]
  assert.deepEqual(
    ['pt', 'zh', 'zh-Hans', 'zh-Hant'].map((id) => bestVoice(regions, id, ['en-US'])?.name),
    ['Luz', 'Mei', 'Mei', 'Lin'],
  )
  assert.equal(bestVoice(regions, 'pt', ['en-US', 'pt-PT'])?.name, 'Ana')
  assert.equal(manyLanguages(voices), true)
  assert.equal(manyLanguages([voices[0], voices[1]]), false)
  assert.equal(suggestsBetterVoice([voices[0]], ['en-US']), true)
  assert.equal(suggestsBetterVoice(voices, ['en-US']), false)
  assert.equal(suggestsBetterVoice(voices, ['pl-PL']), true)
})
test('a failing gateway voice is skipped for half an hour and announced once', () => {
  const memory = new VoiceFallback()
  assert.equal(memory.failing('ivy', 0), false)
  memory.remember('ivy', 1000)
  assert.equal(memory.failing('ivy', 1000 + 29 * 60_000), true)
  assert.equal(memory.failing('otto', 1000), false)
  assert.equal(memory.failing('ivy', 1000 + 30 * 60_000), false)
  assert.deepEqual(
    [memory.claimNotice('ivy'), memory.claimNotice('ivy'), memory.claimNotice('otto')],
    [true, false, true],
  )
  memory.remember('ivy', 1000)
  memory.forget()
  assert.equal(memory.failing('ivy', 1001), false)
})
test('Read Replies Aloud follows the gateway until the person chooses', () => {
  assert.equal(readsAloud({ appearance: {} }), false)
  assert.equal(readsAloud({ appearance: {}, gatewayReadsReplies: true }), true)
  assert.equal(readsAloud({ appearance: { [autoReadKey]: false }, gatewayReadsReplies: true }), false)
  assert.equal(readsAloud({ appearance: { [autoReadKey]: true }, gatewayReadsReplies: false }), true)
})
test('the speech languages lead with the person’s own and keep an earlier choice', () => {
  const fallback: [string, string][] = [
    ['en-US', 'English (US)'],
    ['nl-NL', 'Nederlands'],
  ]
  const rows = languageOptions(
    ['pt-PT', 'da-DK', 'en-US', 'pt_BR', 'da-DK'],
    'tr-TR',
    ['en-US', 'pt-BR'],
    fallback,
    'en',
  )
  assert.deepEqual(
    rows.map(([id]) => id),
    ['system', 'en-US', 'pt-BR', 'da-DK', 'pt-PT', 'tr-TR'],
  )
  assert.equal(rows[0][1], 'Automatic (English)')
  assert.equal(rows[3][1], 'Danish (Denmark)')
  assert.deepEqual(
    languageOptions([], 'system', ['en-US'], fallback, 'en').map(([id]) => id),
    ['system', 'en-US', 'nl-NL'],
  )
  assert.deepEqual(languageTags('{"type":"languages","languages":"da-DK pt-BR da-dk ../x zh-Hant-TW"}'), [
    'da-DK',
    'pt-BR',
    'zh-Hant-TW',
  ])
  assert.deepEqual(languageTags('{"type":"unavailable"}'), [])
})
test('the reply’s language needs enough text and a sure answer, and never throws', async () => {
  const asked: string[] = []
  const say = (answer: string) => (text: string) => {
    asked.push(text)
    return Promise.resolve(answer)
  }
  assert.equal(await textLanguage({ text: 'Hola a todas las personas' }, say('{"es":0.98}')), 'es')
  assert.equal(await textLanguage({ text: 'Hola a todas las personas' }, say('{"es":0.4}')), undefined)
  assert.equal(await textLanguage({ text: 'Hola a todas las personas' }, say('no')), undefined)
  assert.equal(
    await textLanguage({ text: 'Hola a todas las personas' }, () => Promise.reject(Error())),
    undefined,
  )
  assert.equal(await textLanguage({ text: ' Hola. ' }, say('{"es":1}')), undefined)
  await textLanguage({ text: 'a'.repeat(5000) }, say('{}'))
  assert.equal(asked.at(-1)!.length, 600)
  await assert.rejects(textLanguage({ text: 4 as never }))
  if (process.platform === 'darwin')
    assert.equal(await textLanguage({ text: 'Das ist ein kurzer Satz über das Wetter von heute.' }), 'de')
})
test('ElevenLabs voices are read by name for the chosen Bot, and a refusal is not an empty list', async () => {
  const paths: unknown[] = []
  const answer = (value: Record<string, unknown>) =>
    elevenLabsVoices(async ({ path, profile }) => {
      paths.push([profile, path])
      return value
    }, 'ivy')
  assert.deepEqual(
    await answer({
      available: true,
      voices: [
        { voice_id: 'v1', label: 'Birch' },
        { voice_id: 'v2', name: 'Alder' },
        { voice_id: 'v3' },
        { label: 'No id' },
        5,
      ],
    }),
    [
      { id: 'v1', label: 'Birch' },
      { id: 'v2', label: 'Alder' },
      { id: 'v3', label: 'v3' },
    ],
  )
  assert.deepEqual(paths, [['ivy', '/api/audio/elevenlabs/voices']])
  assert.equal(await answer({ available: false, voices: [] }), null)
  assert.equal(await answer({}), null)
  assert.deepEqual(await answer({ voices: [] }), [])
  assert.equal(await elevenLabsVoices(() => Promise.reject(Error('404')), 'ivy'), null)
})

const facts: DiagnosticFacts = {
  permission: 'allowed',
  owner: 'dictation',
  microphone: true,
  input: 'Studio Microphone',
  output: 'Headphones',
  holds: 2,
  memo: false,
  liveWords: 'on this device (en-US)',
}
test('the diagnostics line, rows and sizes read as the iPhone’s', () => {
  assert.equal(
    testStatusText({ is: 'recorded', bytes: 96044, input: 'Studio Microphone' }, false),
    'Recorded 94 KB (audio/wav) from “Studio Microphone”.',
  )
  assert.equal(testStatusText({ is: 'played', seconds: 3.04 }, false), 'Played 3.0 s.')
  assert.equal(testStatusText({ is: 'transcribed', words: '  ' }, false), 'Transcribed: (no speech detected)')
  assert.equal(
    testStatusText({ is: 'transcribed', words: 'hi $& there' }, false),
    'Transcribed: “hi $& there”',
  )
  assert.equal(testStatusText({ is: 'transcribeFailed' }, false), 'Transcription failed on the gateway.')
  assert.equal(
    testStatusText({ is: 'recordFailed', reason: 'No microphone\nat https://example.com/a?token=b' }, false),
    'Recording failed: No microphone at (address).',
  )
  assert.equal(reasonSentence(), 'Unknown reason.')
  assert.deepEqual([0, 1, 3].map(awakeHolds), ['no', 'yes (1 hold)', 'yes (3 holds)'])
  assert.deepEqual([12, 2048, 3 * 1024 * 1024].map(soundSize), ['12 bytes', '2 KB', '3.0 MB'])
  assert.deepEqual(['not asked', 'Studio mic'].map(shownFact), ['Not asked', 'Studio mic'])
  assert.equal(
    factRows({ ...facts, input: undefined, owner: undefined }).find((row) => row.name === 'Audio in use by')
      ?.value,
    'nothing',
  )
})
test('the report holds facts and events, never the words or an address', () => {
  const text = voiceReport({
    version: '0.5.0',
    system: '26.0',
    now: new Date('2026-01-02T03:04:05.678Z'),
    rows: factRows(facts),
    onDevice: false,
    status: { is: 'transcribed', words: 'the garden plan' },
    events: [{ at: new Date(2026, 0, 2, 9, 8, 7).getTime(), text: 'diagnostics: test take began' }],
  })
  assert.match(
    text,
    /^HQ Bot voice diagnostics\nTime: 2026-01-02T03:04:05Z\nApp: HQ Bot 0\.5\.0 · Mac · macOS 26\.0\nMicrophone permission: allowed\n/,
  )
  assert.match(
    text,
    /\nTest: Transcribed: \(speech found\)\nRecent audio events:\n {2}09:08:07 diagnostics: test take began$/,
  )
  assert.ok(!text.includes('garden'))
  assert.match(
    voiceReport({
      version: '1',
      system: '26',
      now: new Date(),
      rows: [],
      onDevice: true,
      status: { is: 'start' },
      events: [],
    }),
    /\n {2}None yet\.$/,
  )
})
