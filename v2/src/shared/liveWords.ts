export type LiveSource = 'mac' | 'gateway'
export type Recognition = 'clip' | 'preview' | LiveSource
export type LanguageStatus = {
  state: 'unavailable' | 'installed' | 'missing'
  language: string
}
export type WordsInput = { profile: string; id: string } & (
  | { action: 'start'; source: LiveSource; language: string; conversation: boolean }
  | { action: 'audio'; data: ArrayBuffer }
  | { action: 'finish' | 'cancel' }
)
export type WordsOps = {
  liveWords: [WordsInput, { text: string; incomplete?: boolean; failed?: boolean }]
  languageModel: [{ language: string; install?: boolean }, LanguageStatus]
}

export const liveWordsKey = 'hq.voice.liveWords'
export function wordsMode(
  p: {
    appearance?: Record<string, unknown>
    recognition?: Recognition
    dictationPreview?: boolean
    gatewayTranscription?: boolean
  },
  mac = true,
): Recognition {
  if (p.appearance?.[liveWordsKey] === false) return 'clip'
  // Sync controls live vs. final transcription. The audio destination and
  // approval to send sound off this device are always local choices.
  if (mac && p.appearance?.[liveWordsKey] === true && (!p.recognition || p.recognition === 'clip'))
    return 'mac'
  if (!mac && p.recognition === 'mac') return 'clip'
  if (p.recognition === 'gateway') return p.gatewayTranscription ? 'gateway' : 'clip'
  if (p.recognition === 'mac' || p.recognition === 'preview' || p.recognition === 'clip') return p.recognition
  return p.dictationPreview ? 'preview' : 'clip'
}
