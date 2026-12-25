export type LiveSource = 'mac' | 'gateway'
export type Recognition = 'clip' | 'preview' | LiveSource
export type LanguageStatus = {
  state: 'unavailable' | 'installed' | 'missing'
  language: string
  /** Bytes, where HQ downloads the model itself. */
  size?: number
  received?: number
}
export type WordsInput = { profile: string; id: string } & (
  | { action: 'start'; source: LiveSource; language: string; conversation: boolean }
  | { action: 'audio'; data: ArrayBuffer }
  | { action: 'finish' | 'cancel' }
)
export type WordsOps = {
  liveWords: [WordsInput, { text: string; incomplete?: boolean; failed?: boolean }]
  languageModel: [{ language: string; install?: boolean; remove?: boolean }, LanguageStatus]
}

export const liveWordsKey = 'hq.voice.liveWords'
export function wordsMode(
  p: {
    appearance?: Record<string, unknown>
    recognition?: Recognition
    dictationPreview?: boolean
    gatewayTranscription?: boolean
  },
  /** This computer can recognize speech. */
  local = true,
  /** Its speech model comes with the system, so a choice synced from another Mac works here too. */
  builtIn = local,
): Recognition {
  if (p.appearance?.[liveWordsKey] === false) return 'clip'
  // Sync controls live vs. final transcription. The audio destination and
  // approval to send sound off this device are always local choices.
  if (builtIn && p.appearance?.[liveWordsKey] === true && (!p.recognition || p.recognition === 'clip'))
    return 'mac'
  if (!local && p.recognition === 'mac') return 'clip'
  if (p.recognition === 'gateway') return p.gatewayTranscription ? 'gateway' : 'clip'
  if (p.recognition === 'mac' || p.recognition === 'preview' || p.recognition === 'clip') return p.recognition
  return p.dictationPreview ? 'preview' : 'clip'
}
