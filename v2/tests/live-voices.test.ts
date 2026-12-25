import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { liveVoiceChoice } from '../electron/liveVoiceChoice'
import { allowsRead } from '../src/shared/readOnly'
import {
  liveVoices,
  ownVoices,
  spokenVoice,
  voiceName,
  voicePatch,
  writtenVoice,
} from '../src/shared/liveVoices'
import type { HttpRequest } from '../electron/gatewayHttp'

test('the config names a voice in lower case, a missing one is the engine default and custom ids keep their name', () => {
  const config = {
    voice: {
      gpt_live: { voice: ' Quartz ' },
      grok_live: { voice: '' },
      elevenlabs_live: { voice: 'my-voice' },
    },
  }
  assert.equal(writtenVoice('gpt-live', config), 'quartz')
  // Hermes 1.1 fills its own default in, and nobody picked that one.
  assert.equal(writtenVoice('gpt-live', { voice: { gpt_live: { voice: 'cedar' } } }), undefined)
  assert.equal(writtenVoice('grok-live', config), undefined)
  assert.equal(writtenVoice('gpt-live', undefined), undefined)
  assert.equal(writtenVoice('gpt-live', { voice: { gpt_live: { voice: 7 } } }), undefined)
  assert.equal(spokenVoice('gpt-live'), 'cedar')
  assert.equal(spokenVoice('grok-live'), 'ara')
  assert.equal(spokenVoice('elevenlabs-live'), 'brian')
  assert.equal(voiceName('elevenlabs-live', 'my-voice'), 'My-voice')
  assert.equal(voiceName('gpt-live', 'ripple'), 'Ripple')
  assert.equal(spokenVoice('gemini-live'), 'Kore')
  assert.equal(writtenVoice('gemini-live', { voice: { gemini_live: { voice: ' puck' } } }), 'Puck')
  assert.equal(spokenVoice('gemini-live', 'StudioVoice'), 'StudioVoice')
  assert.deepEqual(voicePatch('grok-live', 'rex'), { voice: { grok_live: { voice: 'rex' } } })
})

test('every listed voice has a recorded sample and one place in the list', () => {
  for (const engine of ['gpt-live', 'grok-live'] as const) {
    const ids = liveVoices[engine].map((v) => v.id)
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(ids.includes(spokenVoice(engine)))
    for (const id of ids)
      assert.ok(
        existsSync(join(import.meta.dirname, '..', 'assets', 'voices', `voice-${engine}-${id}.m4a`)),
        id,
      )
  }
  assert.equal(liveVoices['gpt-live'].length, 14)
  assert.equal(new Set(liveVoices['gemini-live'].map((v) => v.id)).size, 30)
})

test('only a bot with another written voice is asked about', () => {
  const bots = [
    { id: 'ivy', name: 'Ivy' },
    { id: 'wren', name: 'Wren', voice: 'marin' },
    { id: 'juno', name: 'Juno', voice: 'stone' },
    { id: 'herald', name: 'Herald', voice: 'tempo' },
  ]
  assert.deepEqual(
    ownVoices('marin', 'tempo', bots).map((b) => b.id),
    ['juno'],
  )
})

test('the main process writes one listed voice to one connected bot and reports a refusal', async () => {
  const calls: HttpRequest[] = []
  let ok = true
  const run = liveVoiceChoice(
    async (q) => {
      calls.push(q)
      return q.method === 'PUT' ? { ok } : { voice: { gpt_live: { voice: 'stone' }, secret: 'hidden' } }
    },
    (profile) => (profile === 'otto' ? 'home' : undefined),
  )
  assert.deepEqual(await run({ profile: 'otto', engine: 'gpt-live' }), { voice: 'stone' })
  assert.deepEqual(await run({ profile: 'otto', engine: 'gpt-live', voice: 'ripple' }), { voice: 'ripple' })
  const [read, write] = calls
  assert.equal(read.method, undefined)
  assert.equal(write.method, 'PUT')
  assert.equal(write.path, '/api/config')
  assert.deepEqual(write.body, { config: { voice: { gpt_live: { voice: 'ripple' } } } })
  await assert.rejects(run({ profile: 'otto', engine: 'gpt-live', voice: '../secret' }), /from the list/)
  await assert.rejects(run({ profile: 'otto', engine: 'elevenlabs-live', voice: 'brian' }), /from the list/)
  await assert.rejects(run({ profile: 'otto', engine: 'constructor' as 'gpt-live' }), /engine/)
  await assert.rejects(run({ profile: 'wren', engine: 'gpt-live' }), /connected Bot/)
  assert.equal(calls.length, 2)
  ok = false
  await assert.rejects(run({ profile: 'otto', engine: 'grok-live', voice: 'rex' }), /did not save/)
  assert.equal(allowsRead('liveVoiceChoice', { profile: 'otto', engine: 'gpt-live' }), true)
  assert.equal(allowsRead('liveVoiceChoice', { profile: 'otto', engine: 'gpt-live', voice: 'rex' }), false)
})

test('a gateway that fills in no default reports the voice it speaks with', async () => {
  const asked: string[] = []
  const run = liveVoiceChoice(
    async (q) => {
      asked.push(q.path)
      if (q.path === '/api/config')
        return q.profile === 'ivy' ? { voice: { gpt_live: { voice: 'cedar' } } } : {}
      if (q.profile === 'wren') throw Error('offline')
      return { engines: { 'gpt-live': { available: true, voice: 'marin' } } }
    },
    () => 'home',
  )
  assert.deepEqual(await run({ profile: 'otto', engine: 'gpt-live' }), {
    voice: undefined,
    reported: 'marin',
  })
  assert.deepEqual(await run({ profile: 'wren', engine: 'gpt-live' }), { voice: undefined })
  asked.length = 0
  assert.deepEqual(await run({ profile: 'ivy', engine: 'gpt-live' }), { voice: undefined })
  assert.deepEqual(asked, ['/api/config'])
})
