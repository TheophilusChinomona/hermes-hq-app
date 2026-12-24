import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { readSpeechToText, saveSpeechToText, speechToText } from '../electron/speechToText'
import { providerName } from '../src/shared/speechToText'

const answer = {
  name: 'stt',
  has_category: true,
  stt_auto_provider: 'local',
  providers: [
    { name: 'Nous Subscription', managed_nous_feature: 'openai-audio', stt_provider: 'openai', status: 'needs_auth', auth_detail: 'not_entitled' },
    { name: 'Local Whisper', stt_provider: 'local', status: 'ready', tag: 'Free' },
    { name: 'Gemini', stt_provider: 'gemini', status: 'needs_keys', env_vars: [{ key: 'GEMINI_API_KEY', is_set: false }, { key: 'bad key' }] },
    { name: 'New Service', stt_provider: 'newthing', status: 'half_ready' },
  ],
}

test('the list comes from the gateway, with readiness, an unknown service and what automatic uses', () => {
  const setup = readSpeechToText(answer, {})!
  assert.deepEqual(setup.providers.map((p) => [p.id, p.status]), [
    ['nous', 'plan'], ['local', 'ready'], ['gemini', 'keys'], ['newthing', 'unknown'],
  ])
  assert.deepEqual(setup.providers[2].keys, ['GEMINI_API_KEY'])
  assert.deepEqual([setup.selected, providerName(setup, setup.automatic!)], ['', 'Local Whisper'])
  assert.equal(setup.gemini, undefined)
  const gemini = readSpeechToText({ ...answer, stt_auto_provider: null }, { stt: { provider: 'gemini', gemini: { mode: 'smart' } } })!
  assert.equal(gemini.automatic, undefined)
  assert.deepEqual(gemini.gemini, { model: 'gemini-transcribe-1', language: '', mode: 'smart' })
})

test('older gateways keep the plain settings page', async () => {
  assert.equal(readSpeechToText({ providers: [{ name: 'Local Whisper', status: 'ready' }] }, {}), undefined)
  const old: GatewayHttp = async () => {
    throw new GatewayHttpError(404)
  }
  assert.equal(await speechToText(old, { profile: 'wren' }), undefined)
  await assert.rejects(saveSpeechToText(old, { profile: 'wren', change: { provider: '' } }), /cannot change/)
  await assert.rejects(speechToText(async () => { throw new GatewayHttpError(502) }, { profile: 'wren' }))
})

test('a listed service is picked by its row, automatic clears the choice, and Gemini settings are checked', async () => {
  const sent: HttpRequest[] = []
  let provider: string | null = 'gemini'
  const http: GatewayHttp = async (q) => {
    if (q.method === 'PUT') {
      sent.push(q)
      return { ok: true }
    }
    return q.path === '/api/config' ? { stt: { provider } } : answer
  }
  const save = (change: Parameters<typeof saveSpeechToText>[1]['change']) => saveSpeechToText(http, { profile: 'wren', change })
  await save({ provider: 'nous' })
  await save({ provider: '' })
  await save({ gemini: { language: 'es', mode: 'smart' } })
  assert.deepEqual(sent.map((q) => [q.path, q.body]), [
    ['/api/tools/toolsets/stt/provider', { provider: 'Nous Subscription' }],
    ['/api/config', { config: { stt: { provider: null } } }],
    ['/api/config', { config: { stt: { gemini: { language: 'es', mode: 'smart' } } } }],
  ])
  assert.ok(sent.every((q) => q.profile === 'wren' && q.includeDefaultProfile))
  await assert.rejects(save({ provider: 'missing' }), /listed speech service/)
  await assert.rejects(save({ gemini: { language: 'not a code' } }), /language code/)
  await assert.rejects(save({ gemini: { model: 'two words' } }), /model name/)
  provider = null
  await assert.rejects(save({ gemini: { mode: 'smart' } }), /Choose Gemini/)
  assert.equal(sent.length, 3)
})
