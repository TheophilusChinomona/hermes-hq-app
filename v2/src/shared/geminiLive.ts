export const geminiVoices = [
  'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr', 'Callirrhoe', 'Autonoe', 'Enceladus',
  'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia',
  'Sadaltager', 'Sulafat',
]
export const geminiPaces = ['patient', 'balanced', 'snappy'] as const
/** What a bot's gateway has saved for Gemini Live. */
export type GeminiSettings = {
  voice: string
  /** Empty means automatic: the gateway’s own default. */
  model: string
  search: boolean
  pace: (typeof geminiPaces)[number]
}
export const geminiDefaults: GeminiSettings = { voice: 'Kore', model: '', search: false, pace: 'balanced' }
export const geminiModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{1,80}$/.test(value)
const voiceName = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{1,40}$/.test(value)

export function readGemini(saved: Record<string, unknown>): GeminiSettings {
  const model = typeof saved.model === 'string' ? saved.model.trim().replace(/^models\//, '') : ''
  return {
    voice: voiceName(saved.voice) ? saved.voice : geminiDefaults.voice,
    model: geminiModel(model) ? model : geminiDefaults.model,
    search: saved.google_search === true,
    pace: geminiPaces.find((pace) => pace === saved.turn_detection) ?? geminiDefaults.pace,
  }
}
/** Automatic, what the key can use, and a saved model that is no longer listed. */
export const geminiChoices = (listed: string[], saved: string) => [...new Set(['', ...listed, saved])]
export function geminiPatch(change: Partial<GeminiSettings>) {
  const { voice, model, search, pace } = change
  if (
    (voice !== undefined && !voiceName(voice)) ||
    (model !== undefined && model !== '' && !geminiModel(model)) ||
    (search !== undefined && typeof search !== 'boolean') ||
    (pace !== undefined && !geminiPaces.includes(pace))
  )
    throw Error('Check the Gemini Live settings.')
  return {
    ...(voice !== undefined ? { voice } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(search !== undefined ? { google_search: search } : {}),
    ...(pace !== undefined ? { turn_detection: pace } : {}),
  }
}
