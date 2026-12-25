export const geminiPaces = ['patient', 'balanced', 'snappy'] as const
/** What a bot's gateway has saved for Gemini Live. The voice is chosen like any other engine's (liveVoices.ts). */
export type GeminiSettings = {
  /** Empty means automatic: the gateway’s own default. */
  model: string
  search: boolean
  pace: (typeof geminiPaces)[number]
}
export const geminiDefaults: GeminiSettings = { model: '', search: false, pace: 'balanced' }
export const geminiModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{1,80}$/.test(value)

export function readGemini(saved: Record<string, unknown>): GeminiSettings {
  const model = typeof saved.model === 'string' ? saved.model.trim().replace(/^models\//, '') : ''
  return {
    model: geminiModel(model) ? model : geminiDefaults.model,
    search: saved.google_search === true,
    pace: geminiPaces.find((pace) => pace === saved.turn_detection) ?? geminiDefaults.pace,
  }
}
/** Automatic, what the key can use, and a saved model that is no longer listed. */
export const geminiChoices = (listed: string[], saved: string) => [...new Set(['', ...listed, saved])]
export function geminiPatch(change: Partial<GeminiSettings>) {
  const { model, search, pace } = change
  if (
    (model !== undefined && model !== '' && !geminiModel(model)) ||
    (search !== undefined && typeof search !== 'boolean') ||
    (pace !== undefined && !geminiPaces.includes(pace))
  )
    throw Error('Check the Gemini Live settings.')
  return {
    ...(model !== undefined ? { model } : {}),
    ...(search !== undefined ? { google_search: search } : {}),
    ...(pace !== undefined ? { turn_detection: pace } : {}),
  }
}
