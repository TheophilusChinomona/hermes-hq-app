// The voices a live engine speaks with. Keep the list, order and wording aligned with LiveVoices.swift.
// Each bot's own config.yaml holds the choice, so every device hears the same voice.
import { record, string } from './identity'
import { liveEngines, type VoiceEngine } from './liveVoice'

export type LiveVoiceName = { id: string; name: string; feel: string }
export type BotVoice = { id: string; name: string; voice?: string }
export type LiveVoiceChoiceOps = {
  // Without `voice` this only reads. `voice` is absent when nobody picked one for the bot.
  // `reported` is what an older gateway speaks with then.
  liveVoiceChoice: [
    { profile: string; engine: VoiceEngine; voice?: string },
    { voice?: string; reported?: string },
  ]
}

const configKeys: Record<VoiceEngine, string> = {
  'gpt-live': 'gpt_live',
  'grok-live': 'grok_live',
  'elevenlabs-live': 'elevenlabs_live',
  'gemini-live': 'gemini_live',
}
// Since Hermes 1.1. An older gateway reports the voice it uses.
const defaults: Record<VoiceEngine, string> = {
  'gpt-live': 'cedar',
  'grok-live': 'ara',
  'elevenlabs-live': 'brian',
  'gemini-live': 'Kore',
}
const list = (feel: string, ids: string): LiveVoiceName[] =>
  ids.split(' ').map((id) => ({ id, name: capital(id), feel }))
const capital = (id: string) => id.slice(0, 1).toUpperCase() + id.slice(1)
// Higher voices first. ElevenLabs voices belong to the account, so that engine has no list.
export const liveVoices: Record<VoiceEngine, LiveVoiceName[]> = {
  'gpt-live': [
    ...list('Higher', 'delta bossa quartz marin'),
    ...list('Middle', 'willow gleam'),
    ...list('Lower', 'cedar beacon cinder stone vesper tempo'),
    ...list('Deep', 'ripple meridian'),
  ],
  'grok-live': [
    { id: 'ara', name: 'Ara', feel: 'Higher · warm, friendly' },
    { id: 'eve', name: 'Eve', feel: 'Higher · energetic, upbeat' },
    { id: 'sal', name: 'Sal', feel: 'Middle · smooth, balanced' },
    { id: 'leo', name: 'Leo', feel: 'Lower' },
    { id: 'rex', name: 'Rex', feel: 'Lower · confident, clear' },
  ],
  // Google's prebuilt voices, in its own words. "Tone" keeps two of them apart from the Clear and Forward buttons.
  'gemini-live': [
    { id: 'Kore', name: 'Kore', feel: 'Firm' },
    { id: 'Achernar', name: 'Achernar', feel: 'Soft' },
    { id: 'Achird', name: 'Achird', feel: 'Friendly' },
    { id: 'Algenib', name: 'Algenib', feel: 'Gravelly' },
    { id: 'Algieba', name: 'Algieba', feel: 'Smooth' },
    { id: 'Alnilam', name: 'Alnilam', feel: 'Firm' },
    { id: 'Aoede', name: 'Aoede', feel: 'Breezy' },
    { id: 'Autonoe', name: 'Autonoe', feel: 'Bright' },
    { id: 'Callirrhoe', name: 'Callirrhoe', feel: 'Easy-going' },
    { id: 'Charon', name: 'Charon', feel: 'Informative' },
    { id: 'Despina', name: 'Despina', feel: 'Smooth' },
    { id: 'Enceladus', name: 'Enceladus', feel: 'Breathy' },
    { id: 'Erinome', name: 'Erinome', feel: 'Clear tone' },
    { id: 'Fenrir', name: 'Fenrir', feel: 'Excitable' },
    { id: 'Gacrux', name: 'Gacrux', feel: 'Mature' },
    { id: 'Iapetus', name: 'Iapetus', feel: 'Clear tone' },
    { id: 'Laomedeia', name: 'Laomedeia', feel: 'Upbeat' },
    { id: 'Leda', name: 'Leda', feel: 'Youthful' },
    { id: 'Orus', name: 'Orus', feel: 'Firm' },
    { id: 'Puck', name: 'Puck', feel: 'Upbeat' },
    { id: 'Pulcherrima', name: 'Pulcherrima', feel: 'Forward tone' },
    { id: 'Rasalgethi', name: 'Rasalgethi', feel: 'Informative' },
    { id: 'Sadachbia', name: 'Sadachbia', feel: 'Lively' },
    { id: 'Sadaltager', name: 'Sadaltager', feel: 'Knowledgeable' },
    { id: 'Schedar', name: 'Schedar', feel: 'Even' },
    { id: 'Sulafat', name: 'Sulafat', feel: 'Warm' },
    { id: 'Umbriel', name: 'Umbriel', feel: 'Easy-going' },
    { id: 'Vindemiatrix', name: 'Vindemiatrix', feel: 'Gentle' },
    { id: 'Zephyr', name: 'Zephyr', feel: 'Bright' },
    { id: 'Zubenelgenubi', name: 'Zubenelgenubi', feel: 'Casual' },
  ],
  'elevenlabs-live': [],
}
/** The app holds samples of OpenAI's and xAI's voices only. */
export const hasSamples = (engine: VoiceEngine) => engine === 'gpt-live' || engine === 'grok-live'

export const isLiveEngine = (value: unknown): value is VoiceEngine =>
  typeof value === 'string' && Object.hasOwn(liveEngines, value)

/** The voice the engine would use for what the config or the gateway's status says. Google's names keep their capital. */
export function spokenVoice(engine: VoiceEngine, written?: string) {
  const text = written?.trim() ?? ''
  if (!text) return defaults[engine]
  const plain = text.toLowerCase()
  return engine === 'gemini-live'
    ? (liveVoices[engine].find((v) => v.id.toLowerCase() === plain)?.id ?? text)
    : plain
}

export const voiceName = (engine: VoiceEngine, id: string) =>
  liveVoices[engine].find((v) => v.id === id)?.name ?? capital(id)

/** The gateway merges this patch, so only the one voice changes. */
export const voicePatch = (engine: VoiceEngine, voice: string) => ({
  voice: { [configKeys[engine]]: { voice } },
})

/** What the config holds for this engine's voice, picked or filled in by Hermes. */
export const voiceSetting = (engine: VoiceEngine, config: unknown) =>
  string(record(record(record(config).voice)[configKeys[engine]]).voice).trim()

/** The voice someone picked for a bot. Hermes 1.1 fills its own default in, so that one counts as nobody's choice. */
export function writtenVoice(engine: VoiceEngine, config: unknown) {
  const voice = spokenVoice(engine, voiceSetting(engine, config))
  return voice === defaults[engine] ? undefined : voice
}

/** The bots that would lose a voice of their own if every bot got `picking`. */
export const ownVoices = (shared: string, picking: string, bots: BotVoice[]) =>
  bots.filter((b) => b.voice && b.voice !== shared && b.voice !== picking)
