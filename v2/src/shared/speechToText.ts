export type SpeechStatus = 'ready' | 'keys' | 'signin' | 'plan' | 'setup' | 'unknown'
export type SpeechProvider = { id: string; name: string; tag?: string; status: SpeechStatus; keys: string[] }
export type SpeechToText = {
  providers: SpeechProvider[]
  /** The saved choice. Empty means automatic. */
  selected: string
  /** What automatic uses right now: a provider id, `none`, or `disabled`. */
  automatic?: string
  gemini?: { model: string; language: string; mode: 'verbatim' | 'smart' }
}
export type SpeechToTextChange =
  | { provider: string }
  | { gemini: { model?: string; language?: string; mode?: 'verbatim' | 'smart' } }
export type SpeechToTextOps = {
  speechToText: [{ profile: string }, SpeechToText | undefined]
  saveSpeechToText: [{ profile: string; change: SpeechToTextChange }, SpeechToText | undefined]
}
export const providerName = (setup: SpeechToText, id: string) =>
  setup.providers.find((row) => row.id === id)?.name ?? id
export const geminiModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][\w.:/-]{0,127}$/.test(value)
/** A short language code, or empty for the gateway's own language setting. */
export const speechLanguage = (value: unknown): value is string =>
  typeof value === 'string' && /^([a-z]{2,3}(-[a-z0-9]{2,8})*)?$/i.test(value)
