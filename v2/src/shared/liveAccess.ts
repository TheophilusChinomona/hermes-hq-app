import type { GeminiSettings } from './geminiLive'
import type { VoiceEngine } from './liveVoice'

export type LivePayment = 'auto' | 'subscription' | 'api_key' | 'nous'
/** What the next call of one engine runs on. Never holds a credential. */
export type LiveAccess = {
  available: boolean
  reason?: string
  auth: LivePayment
  next?: Exclude<LivePayment, 'auto'>
  /** Sources this gateway can offer, and whether it holds them. */
  held: Partial<Record<Exclude<LivePayment, 'auto'>, boolean>>
  /** The configured GPT-Live model. Empty means automatic. */
  model?: string
  voice?: string
  picked?: boolean
  gemini?: GeminiSettings
}
export type LiveAccessOps = {
  liveAccess: [{ profile: string; engine: VoiceEngine }, LiveAccess | undefined]
  saveLiveAccess: [
    { profile: string; engine: VoiceEngine; auth?: LivePayment; model?: string; gemini?: Partial<GeminiSettings> },
    LiveAccess | undefined,
  ]
  /** Models this bot’s Gemini key can use for a call. Empty when the gateway cannot list them. */
  geminiModels: [{ profile: string }, string[]]
}
/** What a voice chat starts now. Nothing when the gateway does not say. HQ never switches engines by itself. */
export function voiceSummary(engine: VoiceEngine | 'standard', access?: LiveAccess): 'starts' | 'blocked' | undefined {
  if (engine === 'standard') return 'starts'
  return access && (access.available ? 'starts' : 'blocked')
}
const order = ['subscription', 'api_key', 'nous'] as const
/** Automatic tries your own sign-in, then your key, then Nous credits. A specific choice never switches. */
export function nextSource(auth: LivePayment, held: LiveAccess['held']) {
  return order.find((kind) => (auth === 'auto' || auth === kind) && held[kind])
}
export const gptLiveModels = ['gpt-live-1.2', 'gpt-live-1.1', 'gpt-live-1']
export const liveModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][\w.:/-]{0,127}$/.test(value)
