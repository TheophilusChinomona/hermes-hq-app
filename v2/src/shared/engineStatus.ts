import { liveEngines, type VoiceEngine } from './liveVoice'
import type { Ops } from './types'

export type SpeechStatus = Ops['speechStatus'][1]
export const engineHints: Record<VoiceEngine | 'standard', string> = {
  standard: 'Your speech to text, the bot’s reply, then text to speech.',
  'gpt-live':
    'OpenAI’s GPT-Live model talks with you, answers at once and can be talked over, while Hermes does the work. About 5¢ a minute.',
  'grok-live':
    'Grok talks with you and can be talked over, while your bot does the work. Your voice goes to xAI. Uses your SuperGrok or X Premium+ login on the computer, or an xAI API key.',
  'gemini-live':
    'Google’s Gemini Live talks with you and can be talked over, while your bot does the work. Your voice goes to Google. Uses the bot’s Gemini API key. Needs Hermes 1.0.8 or newer.',
  'elevenlabs-live':
    'ElevenLabs’ realtime voice talks with you and can be talked over, while your bot does the work. Your voice goes to ElevenLabs and uses your ElevenLabs plan’s credits. Needs Hermes 1.0 or newer.',
}

const geminiNeeds = 'Needs a gateway running Hermes 1.0.8 or newer.'

/** Why the gateway cannot start an engine, or undefined when it can be chosen. A gateway without a
 * status of its own (`known` unset) is too old for ElevenLabs Live and Gemini Live. `status` is undefined until it is read.
 * `translate` receives a key and the gateway's own reason. */
export function engineBlocked(
  engine: string,
  status: SpeechStatus | undefined,
  translate: (key: string, reason?: string) => string,
): string | undefined {
  if (engine === 'standard' || !status) return
  if (!status.known)
    return engine === 'elevenlabs-live'
      ? translate('Needs a gateway running Hermes 1.0 or newer.')
      : engine === 'gemini-live'
        ? translate(geminiNeeds)
        : undefined
  const found = status.engines.find((item) => item.id === engine)
  if (found?.available) return
  if (engine === 'gemini-live' && !found) return translate(geminiNeeds)
  return found?.reason
    ? translate('Not available: %@', found.reason)
    : translate('Not available on this gateway.')
}

/** The engines the voice button lists. One that cannot start is left out, unless it is the one in use. */
export function menuEngines(current: string, status: SpeechStatus | undefined) {
  return (['standard', ...Object.keys(liveEngines)] as (VoiceEngine | 'standard')[]).filter(
    (engine) => engine === current || !engineBlocked(engine, status, (key) => key),
  )
}
