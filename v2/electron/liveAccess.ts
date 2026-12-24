import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import { reasonText } from './gatewayReason'
import { record, string } from '../src/shared/identity'
import { geminiModel, geminiPatch, readGemini } from '../src/shared/geminiLive'
import { liveModel, nextSource, type LiveAccess, type LiveAccessOps, type LivePayment } from '../src/shared/liveAccess'
import { liveEngines, type LiveRefusal, type VoiceEngine } from '../src/shared/liveVoice'

const payments: LivePayment[] = ['auto', 'subscription', 'api_key', 'nous']
const engineDefaults: Partial<Record<VoiceEngine, string>> = {
  'gpt-live': 'cedar',
  'grok-live': 'ara',
  'elevenlabs-live': 'brian',
  'gemini-live': 'kore',
}
export const noGemini = 'This bot’s gateway does not have Gemini Live. Update Hermes on it first.'
const section = (engine: VoiceEngine) => engine.replaceAll('-', '_')

/** The gateway's own words for a call that did not start. Older gateways give none. */
export function liveRefusal(error: unknown): LiveRefusal | undefined {
  const reason = error instanceof GatewayHttpError ? error.reason : undefined
  if (!reason?.message) return
  return { message: reason.message, ...(reason.kind === 'api_key_rejected' && reason.key ? { key: reason.key } : {}) }
}

/** Say when a call moved to another way of paying. */
export function fundingNotice(engine: VoiceEngine, fallback: unknown) {
  if (!fallback) return
  if (engine === 'grok-live') return 'Grok Live uses your xAI API key for this call. It is billed separately.'
  if (engine !== 'gpt-live') return
  const { to } = record(fallback)
  const target = to === 'nous' ? 'Nous credits' : to === 'api_key' ? 'your API key' : to === 'subscription' ? 'your subscription' : ''
  return target && `GPT-Live switched to ${target} for this call.`
}

export function readAccess(engine: VoiceEngine, status: unknown, config: unknown): LiveAccess | undefined {
  const row = record(record(record(status).engines)[engine])
  const saved = record(record(record(config).voice)[section(engine)])
  // Google bills a key only, so Gemini Live has nothing to choose about paying.
  if (engine === 'gemini-live') {
    const known = typeof row.available === 'boolean'
    return {
      available: row.available === true,
      reason: known ? reasonText(row.reason) : noGemini,
      auth: 'auto',
      held: {},
      ...(known ? { gemini: readGemini(saved) } : {}),
    }
  }
  const voice = string(row.voice).slice(0, 128)
  const chosen = string(saved.voice).trim()
  const look = {
    available: row.available === true,
    reason: reasonText(row.reason),
    ...(voice ? { voice, picked: !!chosen && chosen.toLowerCase() !== engineDefaults[engine] } : {}),
  }
  const credentials = record(row.credentials)
  // Older gateways do not say what pays for a call, so there is nothing to choose.
  if (typeof credentials.subscription !== 'boolean' && typeof credentials.api_key !== 'boolean')
    return voice ? { ...look, auth: 'auto', held: {} } : undefined
  const held: LiveAccess['held'] = {
    subscription: credentials.subscription === true,
    api_key: credentials.api_key === true,
    ...(typeof credentials.nous === 'boolean' ? { nous: credentials.nous } : {}),
  }
  const auth = payments.find((kind) => kind === row.auth) ?? 'auto'
  const model = string(saved.model).trim()
  return {
    ...look,
    auth,
    held,
    next: nextSource(auth, held),
    ...(engine === 'gpt-live' ? { model: liveModel(model) ? model : '' } : {}),
  }
}

export async function liveAccess(http: GatewayHttp, q: LiveAccessOps['liveAccess'][0]) {
  if (!Object.hasOwn(liveEngines, q.engine)) throw Error('Choose a live voice engine.')
  const request = { profile: q.profile, includeDefaultProfile: true, timeout: 15000 }
  let status
  try {
    status = await http({ ...request, path: '/api/audio/voice-live/status' })
  } catch (error) {
    if (error instanceof GatewayHttpError && [404, 405].includes(error.status))
      return q.engine === 'gemini-live' ? readAccess(q.engine, {}, {}) : undefined
    throw error
  }
  const config = await http({ ...request, path: '/api/config', query: { include_defaults: 'false' } })
  return readAccess(q.engine, status, config)
}

export async function geminiModels(http: GatewayHttp, { profile }: LiveAccessOps['geminiModels'][0]) {
  try {
    const reply = await http({ profile, includeDefaultProfile: true, timeout: 30000, path: '/api/audio/voice-live/gemini/models' })
    const rows: unknown[] = Array.isArray(reply.models) ? reply.models.slice(0, 200) : []
    return [...new Set(rows.map((row) => record(row).id).filter(geminiModel))]
  } catch {
    // An older gateway, or Google refused the key. A model name can still be typed.
    return []
  }
}

export async function saveLiveAccess(http: GatewayHttp, q: LiveAccessOps['saveLiveAccess'][0]) {
  const now = await liveAccess(http, q)
  if (q.gemini) {
    if (!now?.gemini) throw Error(noGemini)
    return write(http, q, geminiPatch(q.gemini))
  }
  if (!now || !Object.keys(now.held).length) throw Error('This gateway cannot change how live calls are paid for.')
  const patch: { auth?: LivePayment; model?: string } = {}
  if (q.auth !== undefined) {
    if (!payments.includes(q.auth) || (q.auth === 'nous' && now.held.nous === undefined))
      throw Error('Choose how to pay for live calls.')
    patch.auth = q.auth
  }
  if (q.model !== undefined) {
    if (q.engine !== 'gpt-live' || (q.model && !liveModel(q.model))) throw Error('Enter a model name without spaces.')
    patch.model = q.model
  }
  return write(http, q, patch)
}

async function write(http: GatewayHttp, q: LiveAccessOps['saveLiveAccess'][0], patch: Record<string, unknown>) {
  const result = await http({
    profile: q.profile,
    includeDefaultProfile: true,
    path: '/api/config',
    method: 'PUT',
    body: { config: { voice: { [section(q.engine)]: patch } } },
  })
  if (result.ok !== true) throw Error('The gateway could not confirm this setting.')
  return liveAccess(http, q)
}
