import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { gatewayReason, refusal } from '../electron/gatewayReason'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { fundingNotice, geminiModels, liveAccess, liveRefusal, readAccess, saveLiveAccess } from '../electron/liveAccess'
import { LiveVoice } from '../electron/liveVoice'
import { geminiChoices } from '../src/shared/geminiLive'
import { voiceSummary } from '../src/shared/liveAccess'
import { allowsRead } from '../src/shared/readOnly'

const failure = (body: unknown, status = 502) => {
  const reason = gatewayReason(body)
  return Object.assign(new GatewayHttpError(status, reason.message), { reason })
}
const status = (row: object, engine = 'gpt-live') => ({ ok: true, engines: { [engine]: row } })

test('the gateway’s reason is read from both shapes, shortened, and never carries a secret', async () => {
  assert.deepEqual(gatewayReason({ detail: 'GPT-Live:\n quota  used up' }), { message: 'GPT-Live: quota used up' })
  const row = gatewayReason({ detail: { message: 'Key refused', kind: 'api_key_rejected', key: 'OPENAI_API_KEY' } })
  assert.deepEqual(row, { message: 'Key refused', kind: 'api_key_rejected', key: 'OPENAI_API_KEY' })
  const secret = gatewayReason({ detail: 'Bad key sk-proj-abcdefghijklmnopqrstuvwxyz123456 sent' }).message!
  assert.doesNotMatch(secret, /abcdefghijkl/)
  assert.equal(gatewayReason({ detail: 'x'.repeat(5000) }).message!.length, 300)
  for (const body of [{}, null, 'text', { detail: 4 }, { detail: [] }]) assert.equal(gatewayReason(body).message, undefined)
  assert.equal((await refusal(new Response('<html>Bad gateway</html>', { status: 502 }))).message, undefined)
  assert.equal((await refusal(Response.json({ detail: 'Try later' }, { status: 503 }))).message, 'Try later')
  assert.deepEqual(await refusal(new Response('{"detail":"' + 'x'.repeat(20000) + '"}', { status: 502 })), {})
})

test('only a refused key links to the key page, and an older gateway keeps the general wording', () => {
  assert.deepEqual(liveRefusal(failure({ detail: { message: 'Key refused', kind: 'api_key_rejected', key: 'XAI_API_KEY' } })), {
    message: 'Key refused',
    key: 'XAI_API_KEY',
  })
  assert.deepEqual(liveRefusal(failure({ detail: { message: 'Busy', kind: 'other', key: 'XAI_API_KEY' } })), { message: 'Busy' })
  assert.equal(liveRefusal(failure({})), undefined)
  assert.equal(liveRefusal(Error('private')), undefined)
})

test('a call that did not start returns the reason from the session or the engine status', async () => {
  const start = { action: 'start' as const, engine: 'grok-live' as const, profile: 'otto', history: [] }
  const run = async (http: GatewayHttp) => {
    const voice = new LiveVoice(http, () => 'studio', () => {})
    return voice.run({ ...start, id: randomUUID() })
  }
  assert.deepEqual(await run(async () => status({ available: false, reason: 'Add an xAI key.' }, 'grok-live')), {
    refused: { message: 'Add an xAI key.' },
  })
  assert.deepEqual(
    await run(async (q) => {
      if (q.path.endsWith('/status')) return status({ available: true }, 'grok-live')
      assert.equal(q.explain, true)
      throw failure({ detail: { message: 'Key refused', kind: 'api_key_rejected', key: 'XAI_API_KEY' } })
    }),
    { refused: { message: 'Key refused', key: 'XAI_API_KEY' } },
  )
  await assert.rejects(run(async () => status({ available: false }, 'grok-live')), /Could not start/)
})

test('a change of payment is announced for GPT-Live and Grok Live only when the gateway reports one', () => {
  assert.equal(fundingNotice('gpt-live', { to: 'api_key' }), 'GPT-Live switched to your API key for this call.')
  assert.match(fundingNotice('grok-live', { to: 'api_key', detail: 'private' })!, /xAI API key/)
  assert.equal(fundingNotice('grok-live', undefined), undefined)
  assert.equal(fundingNotice('elevenlabs-live', { to: 'api_key' }), undefined)
})

test('live access names the next source, the saved model and whether a voice was picked', () => {
  const row = {
    available: true, auth: 'auto', voice: 'cedar', model: 'gpt-live-1.2',
    credentials: { subscription: false, api_key: true, nous: true },
  }
  const auto = readAccess('gpt-live', status(row), {})!
  assert.equal(auto.next, 'api_key')
  assert.equal(auto.model, '')
  assert.equal(auto.picked, false)
  const chosen = readAccess('gpt-live', status({ ...row, auth: 'nous', voice: 'sage' }), {
    voice: { gpt_live: { model: 'gpt-live-1', voice: 'sage' } },
  })!
  assert.deepEqual([chosen.next, chosen.model, chosen.picked], ['nous', 'gpt-live-1', true])
  const locked = readAccess('gpt-live', status({ ...row, auth: 'subscription', reason: 'Sign in to ChatGPT.' }), {})!
  assert.deepEqual([locked.next, locked.reason], [undefined, 'Sign in to ChatGPT.'])
  assert.equal('nous' in readAccess('grok-live', status({ ...row, credentials: { subscription: true, api_key: false } }, 'grok-live'), {})!.held, false)
  assert.equal(readAccess('gpt-live', status({ available: true }), {}), undefined)
})

test('saving writes one bot’s setting and refuses what the gateway cannot do', async () => {
  const sent: HttpRequest[] = []
  const http: GatewayHttp = async (q) => {
    sent.push(q)
    if (q.method === 'PUT') return { ok: true }
    if (q.path === '/api/config') return {}
    return status({ available: true, auth: 'auto', credentials: { subscription: true, api_key: true } })
  }
  await saveLiveAccess(http, { profile: 'ivy', engine: 'gpt-live', auth: 'api_key' })
  await saveLiveAccess(http, { profile: 'ivy', engine: 'gpt-live', model: '' })
  const puts = sent.filter((q) => q.method === 'PUT')
  assert.ok(puts.every((q) => q.profile === 'ivy' && q.includeDefaultProfile))
  assert.deepEqual(puts.map((q) => q.body), [
    { config: { voice: { gpt_live: { auth: 'api_key' } } } },
    { config: { voice: { gpt_live: { model: '' } } } },
  ])
  await assert.rejects(saveLiveAccess(http, { profile: 'ivy', engine: 'gpt-live', auth: 'nous' }), /Choose how to pay/)
  await assert.rejects(saveLiveAccess(http, { profile: 'ivy', engine: 'gpt-live', model: 'two words' }), /model name/)
  await assert.rejects(saveLiveAccess(http, { profile: 'ivy', engine: 'grok-live', model: 'gpt-live-1' }), /cannot change/)
  const old: GatewayHttp = async () => {
    throw new GatewayHttpError(404)
  }
  assert.equal(await liveAccess(old, { profile: 'ivy', engine: 'gpt-live' }), undefined)
  assert.equal(allowsRead('liveAccess', { profile: 'ivy', engine: 'gpt-live' }), true)
  assert.equal(allowsRead('saveLiveAccess', { profile: 'ivy', engine: 'gpt-live', auth: 'auto' }), false)
})

test('the voice settings say what a voice chat starts, and nothing when the gateway does not say', () => {
  assert.equal(voiceSummary('standard'), 'starts')
  assert.equal(voiceSummary('gpt-live'), undefined)
  const row = { voice: 'cedar', credentials: { subscription: false, api_key: true } }
  assert.equal(voiceSummary('gpt-live', readAccess('gpt-live', status({ ...row, available: true }), {})), 'starts')
  assert.equal(voiceSummary('gpt-live', readAccess('gpt-live', status({ ...row, available: false }), {})), 'blocked')
})

test('Gemini Live models come from the bot’s own gateway, and typing a name still works without them', async () => {
  const http: GatewayHttp = async (q) => {
    assert.deepEqual([q.profile, q.path, q.includeDefaultProfile], ['ivy', '/api/audio/voice-live/gemini/models', true])
    return { ok: true, models: [{ id: 'gemini-3.8-live' }, { id: 'gemini-3.8-live' }, { id: 'bad id' }, null, { id: 'gemini-4-live' }] }
  }
  const listed = await geminiModels(http, { profile: 'ivy' })
  assert.deepEqual(listed, ['gemini-3.8-live', 'gemini-4-live'])
  assert.deepEqual(geminiChoices(listed, ''), ['', 'gemini-3.8-live', 'gemini-4-live'])
  assert.deepEqual(geminiChoices([], 'gemini-old'), ['', 'gemini-old'])
  assert.deepEqual(await geminiModels(async () => { throw new GatewayHttpError(404) }, { profile: 'ivy' }), [])
  assert.equal(allowsRead('geminiModels', { profile: 'ivy' }), true)
})
