import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import { record, string } from '../src/shared/identity'
import {
  geminiModel,
  speechLanguage,
  type SpeechStatus,
  type SpeechToText,
  type SpeechToTextOps,
} from '../src/shared/speechToText'

const route = '/api/tools/toolsets/stt/'
const rows = (value: unknown) => (Array.isArray(value) ? value.slice(0, 200).map(record) : [])
const statuses: Record<string, SpeechStatus> = { ready: 'ready', needs_keys: 'keys', needs_auth: 'signin', needs_setup: 'setup' }
// The managed row stores `nous`, whatever backend serves it.
const rowId = (row: Record<string, unknown>) => (row.managed_nous_feature ? 'nous' : string(row.stt_provider).trim())

export function readSpeechToText(answer: unknown, config: unknown): SpeechToText | undefined {
  const data = record(answer)
  const providers = rows(data.providers).filter((row) => rowId(row) && string(row.name))
  // Older gateways do not say which setting each row writes. The plain settings page stays in charge there.
  if (!providers.length || !providers.some((row) => row.stt_provider)) return
  const stt = record(record(config).stt)
  const gemini = record(stt.gemini)
  return {
    providers: providers.map((row) => ({
      id: rowId(row),
      name: string(row.name).slice(0, 120),
      ...(string(row.tag) ? { tag: string(row.tag).slice(0, 200) } : {}),
      status: row.auth_detail === 'not_entitled' ? 'plan' : row.status == null ? 'ready' : statuses[string(row.status)] ?? 'unknown',
      keys: rows(row.env_vars)
        .filter((key) => key.is_set !== true)
        .map((key) => string(key.key))
        .filter((key) => /^[A-Z][A-Z0-9_]{0,127}$/.test(key)),
    })),
    selected: string(stt.provider).trim(),
    ...(typeof data.stt_auto_provider === 'string' ? { automatic: data.stt_auto_provider.slice(0, 120) } : {}),
    ...(string(stt.provider).trim() === 'gemini'
      ? {
          gemini: {
            model: string(gemini.model).trim() || 'gemini-transcribe-1',
            language: string(gemini.language).trim(),
            mode: gemini.mode === 'smart' ? ('smart' as const) : ('verbatim' as const),
          },
        }
      : {}),
  }
}

export async function speechToText(http: GatewayHttp, { profile }: { profile: string }) {
  const request = { profile, includeDefaultProfile: true, timeout: 20000 }
  let answer
  try {
    answer = await http({ ...request, path: route + 'config' })
  } catch (error) {
    if (error instanceof GatewayHttpError && [400, 404, 405].includes(error.status)) return
    throw error
  }
  return readSpeechToText(answer, await http({ ...request, path: '/api/config', query: { include_defaults: 'false' } }))
}

export async function saveSpeechToText(http: GatewayHttp, { profile, change }: SpeechToTextOps['saveSpeechToText'][0]) {
  const setup = await speechToText(http, { profile })
  if (!setup) throw Error('This gateway cannot change speech to text here.')
  const request = { profile, includeDefaultProfile: true, method: 'PUT' as const }
  const configure = (stt: object) => http({ ...request, path: '/api/config', body: { config: { stt } } })
  let result
  if ('provider' in change) {
    const row = setup.providers.find((item) => item.id === change.provider)
    if (row) result = await http({ ...request, path: route + 'provider', body: { provider: row.name } })
    // Null, not empty text: Hermes reads an empty name as a provider it does not know.
    else if (change.provider === '') result = await configure({ provider: null })
    else throw Error('Choose a listed speech service.')
  } else {
    const { model, language, mode } = change.gemini
    if (!setup.gemini) throw Error('Choose Gemini before changing its settings.')
    if (model !== undefined && !geminiModel(model)) throw Error('Enter a model name without spaces.')
    if (language !== undefined && !speechLanguage(language)) throw Error('Enter a language code such as en or es.')
    if (mode !== undefined && mode !== 'verbatim' && mode !== 'smart') throw Error('Choose how Gemini writes your words.')
    result = await configure({ gemini: { ...(model !== undefined && { model }), ...(language !== undefined && { language }), ...(mode && { mode }) } })
  }
  if (result.ok !== true) throw Error('The gateway could not confirm this setting.')
  return speechToText(http, { profile })
}
