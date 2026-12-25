import { record, string } from './identity'

// The speech-to-text and text-to-speech settings, words and choices HQ for iPhone offers (VoiceSettingsCatalog).
// Hermes owns the values. Unknown providers and models stay as they are.

/** In the order the page lists them. */
export const speechKeys = [
  'stt.enabled',
  'stt.provider',
  'stt.local.model',
  'stt.local.language',
  'stt.openai.model',
  'stt.groq.model',
  'stt.mistral.model',
  'stt.elevenlabs.model_id',
  'stt.elevenlabs.language_code',
  'stt.elevenlabs.tag_audio_events',
  'stt.elevenlabs.diarize',
  'stt.streaming',
  'stt.echo_transcripts',
  'voice.max_recording_seconds',
]
export const ttsKeys = [
  'tts.provider',
  'tts.edge.voice',
  'tts.openai.model',
  'tts.openai.voice',
  'tts.elevenlabs.voice_id',
  'tts.elevenlabs.model_id',
  'tts.xai.voice_id',
  'tts.xai.language',
  'tts.xai.speed',
  'tts.xai.auto_speech_tags',
  'tts.xai.optimize_streaming_latency',
  'tts.xai.sample_rate',
  'tts.xai.bit_rate',
  'tts.minimax.model',
  'tts.minimax.voice_id',
  'tts.mistral.model',
  'tts.mistral.voice_id',
  'tts.gemini.model',
  'tts.gemini.voice',
  'tts.neutts.model',
  'tts.neutts.device',
  'tts.kittentts.model',
  'tts.kittentts.voice',
  'tts.piper.voice',
  'tts.deepinfra.model',
  'tts.deepinfra.voice',
  'voice.auto_tts',
]
export const elevenLabsVoiceKey = 'tts.elevenlabs.voice_id'
export const speechLabels: Record<string, string> = {
  'stt.enabled': 'Speech to text',
  'stt.provider': 'Speech to text provider',
  'stt.local.model': 'Local transcription model',
  'stt.local.language': 'Transcription language',
  'stt.openai.model': 'OpenAI speech to text model',
  'stt.groq.model': 'Groq speech to text model',
  'stt.mistral.model': 'Mistral speech to text model',
  'stt.elevenlabs.model_id': 'ElevenLabs speech to text model',
  'stt.elevenlabs.language_code': 'ElevenLabs language',
  'stt.elevenlabs.tag_audio_events': 'Tag audio events',
  'stt.elevenlabs.diarize': 'Tell speakers apart',
  'stt.streaming': 'Live transcription',
  'stt.echo_transcripts': 'Echo transcripts',
  'voice.max_recording_seconds': 'Max dictation length',
  'voice.auto_tts': 'Voice replies on messaging apps',
  'tts.provider': 'Text to speech provider',
  'tts.edge.voice': 'Edge voice',
  'tts.openai.model': 'OpenAI text to speech model',
  'tts.openai.voice': 'OpenAI voice',
  'tts.elevenlabs.voice_id': 'ElevenLabs voice',
  'tts.elevenlabs.model_id': 'ElevenLabs model',
  'tts.xai.voice_id': 'xAI (Grok) voice',
  'tts.xai.language': 'xAI language',
  'tts.xai.speed': 'xAI playback speed',
  'tts.xai.auto_speech_tags': 'xAI auto speech tags',
  'tts.xai.optimize_streaming_latency': 'xAI streaming latency optimization',
  'tts.xai.sample_rate': 'xAI sample rate',
  'tts.xai.bit_rate': 'xAI bit rate',
  'tts.minimax.model': 'MiniMax text to speech model',
  'tts.minimax.voice_id': 'MiniMax voice',
  'tts.mistral.model': 'Mistral text to speech model',
  'tts.mistral.voice_id': 'Mistral voice',
  'tts.gemini.model': 'Gemini text to speech model',
  'tts.gemini.voice': 'Gemini voice',
  'tts.neutts.model': 'NeuTTS model',
  'tts.neutts.device': 'NeuTTS device',
  'tts.kittentts.model': 'KittenTTS model',
  'tts.kittentts.voice': 'KittenTTS voice',
  'tts.piper.voice': 'Piper voice',
  'tts.deepinfra.model': 'DeepInfra text to speech model',
  'tts.deepinfra.voice': 'DeepInfra voice',
}
export const speechDescriptions: Record<string, string> = {
  'stt.enabled': 'Turns voice messages and dictation into text.',
  'stt.streaming': 'Writes your words while you speak, with OpenAI, xAI or ElevenLabs.',
  'stt.echo_transcripts': 'Post the transcript of each voice message back to the chat.',
  'stt.elevenlabs.language_code':
    'Optional ISO-639-3 language code. Leave it empty to let ElevenLabs detect the language.',
  'stt.local.language': 'Local transcribes on the gateway computer. Leave the language empty to detect it.',
  'voice.max_recording_seconds': 'Dictation stops and transcribes after this many seconds (up to 600).',
  'voice.auto_tts':
    'Messaging apps (Telegram, Discord…) answer voice messages with a spoken reply. To hear replies in HQ, turn on Read Aloud.',
  'tts.xai.voice_id': 'xAI voice ID (e.g. eve) or a custom voice ID.',
  'tts.xai.language': 'The language replies are spoken in. Automatic detects it from the text.',
  'tts.xai.speed': 'Playback speed. 0.7 = slower, 1.0 = normal, 1.5 = faster.',
  'tts.xai.auto_speech_tags':
    'Let an LLM insert expressive audio tags ([laughing], [sighs]) into the script before synthesis.',
  'tts.xai.optimize_streaming_latency':
    'Latency vs. quality trade-off. 0 = best quality, 2 = lowest latency.',
  'tts.xai.sample_rate': 'Audio sample rate in Hz. Higher = better quality, larger files.',
  'tts.xai.bit_rate': 'Audio quality of spoken replies.',
  'tts.neutts.device': 'Local inference device for NeuTTS.',
}
/** Closed lists. The gateway's schema can add providers. */
export const speechChoices: Record<string, string[]> = {
  'stt.provider': ['local', 'groq', 'openai', 'mistral', 'xai', 'elevenlabs'],
  'tts.provider': [
    'edge',
    'elevenlabs',
    'openai',
    'xai',
    'minimax',
    'mistral',
    'gemini',
    'neutts',
    'kittentts',
    'piper',
  ],
  'tts.neutts.device': ['cpu', 'cuda', 'mps'],
}
/** Open lists: a typed name is kept. */
export const speechSuggestions: Record<string, string[]> = {
  'stt.local.model': ['tiny', 'base', 'small', 'medium', 'large-v3'],
  'stt.openai.model': ['whisper-1', 'gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'gpt-transcribe'],
  'stt.mistral.model': ['voxtral-mini-latest', 'voxtral-mini-2602'],
  'stt.elevenlabs.model_id': ['scribe_v2', 'scribe_v1'],
  'tts.edge.voice': [
    'en-US-AriaNeural',
    'en-US-JennyNeural',
    'en-US-AndrewNeural',
    'en-US-BrianNeural',
    'en-US-GuyNeural',
    'en-GB-SoniaNeural',
  ],
  'tts.openai.model': ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'],
  'tts.openai.voice': [
    'alloy',
    'ash',
    'ballad',
    'cedar',
    'coral',
    'echo',
    'fable',
    'marin',
    'nova',
    'onyx',
    'sage',
    'shimmer',
    'verse',
  ],
  'tts.elevenlabs.model_id': [
    'eleven_v3',
    'eleven_ttv_v3',
    'eleven_multilingual_v2',
    'eleven_turbo_v2',
    'eleven_turbo_v2_5',
    'eleven_flash_v2',
    'eleven_flash_v2_5',
  ],
  'tts.xai.voice_id': ['eve'],
  'tts.xai.language': [
    'auto',
    'en',
    'es',
    'fr',
    'de',
    'it',
    'pt',
    'pt-BR',
    'nl',
    'pl',
    'ru',
    'uk',
    'tr',
    'ar',
    'hi',
    'ja',
    'ko',
    'zh',
    'id',
    'vi',
    'sv',
  ],
  'tts.minimax.model': ['speech-02-hd', 'speech-02-turbo'],
  'tts.mistral.model': ['voxtral-mini-tts-2603'],
  'tts.gemini.model': ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'],
  'tts.gemini.voice': [
    'Zephyr',
    'Puck',
    'Charon',
    'Kore',
    'Fenrir',
    'Leda',
    'Orus',
    'Aoede',
    'Callirrhoe',
    'Autonoe',
    'Enceladus',
    'Iapetus',
    'Umbriel',
    'Algieba',
    'Despina',
    'Erinome',
    'Algenib',
    'Rasalgethi',
    'Laomedeia',
    'Achernar',
    'Alnilam',
    'Schedar',
    'Gacrux',
    'Pulcherrima',
    'Achird',
    'Zubenelgenubi',
    'Vindemiatrix',
    'Sadachbia',
    'Sadaltager',
    'Sulafat',
  ],
  'tts.neutts.model': [
    'neuphonic/neutts-air-q4-gguf',
    'neuphonic/neutts-air-q8-gguf',
    'neuphonic/neutts-air',
  ],
  'tts.kittentts.model': [
    'KittenML/kitten-tts-nano-0.8-int8',
    'KittenML/kitten-tts-micro-0.8-int8',
    'KittenML/kitten-tts-mini-0.8-int8',
  ],
  'tts.kittentts.voice': ['Jasper'],
  'tts.piper.voice': ['en_US-lessac-medium', 'en_US-amy-medium', 'en_US-ryan-high', 'en_GB-alan-medium'],
  'tts.elevenlabs.voice_id': [],
  'tts.minimax.voice_id': [],
  'tts.mistral.voice_id': [],
}
const makers: Record<string, string> = {
  xai: 'xAI',
  openai: 'OpenAI',
  elevenlabs: 'ElevenLabs',
  groq: 'Groq',
  mistral: 'Mistral',
  local: 'Local',
  edge: 'Microsoft Edge',
  gemini: 'Google Gemini',
  minimax: 'MiniMax',
  neutts: 'NeuTTS',
  kittentts: 'KittenTTS',
  piper: 'Piper',
  deepinfra: 'DeepInfra',
}
export const speechOptionLabels: Record<string, Record<string, string>> = {
  'stt.provider': makers,
  'tts.provider': makers,
  'tts.neutts.device': { cpu: 'CPU', cuda: 'CUDA', mps: 'MPS' },
  // The saved value stays the id. These only say what it is.
  'tts.edge.voice': {
    'en-US-AriaNeural': 'Aria (US)',
    'en-US-JennyNeural': 'Jenny (US)',
    'en-US-AndrewNeural': 'Andrew (US)',
    'en-US-BrianNeural': 'Brian (US)',
    'en-US-GuyNeural': 'Guy (US)',
    'en-GB-SoniaNeural': 'Sonia (UK)',
  },
  'tts.xai.language': {
    auto: 'Automatic',
    en: 'English',
    es: 'Spanish',
    fr: 'French',
    de: 'German',
    it: 'Italian',
    pt: 'Portuguese',
    'pt-BR': 'Portuguese (Brazil)',
    nl: 'Dutch',
    pl: 'Polish',
    ru: 'Russian',
    uk: 'Ukrainian',
    tr: 'Turkish',
    ar: 'Arabic',
    hi: 'Hindi',
    ja: 'Japanese',
    ko: 'Korean',
    zh: 'Chinese',
    id: 'Indonesian',
    vi: 'Vietnamese',
    sv: 'Swedish',
  },
  'stt.local.model': { tiny: 'Tiny', base: 'Base', small: 'Small', medium: 'Medium', 'large-v3': 'Large v3' },
}
/** What an empty value means where it means something. */
export const emptySpeech = new Set(['stt.local.language', 'stt.elevenlabs.language_code'])

export function recordingProblem(key: string, value: unknown) {
  if (key !== 'voice.max_recording_seconds') return
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || number > 600)
    return 'Type a whole number from 1 to 600.'
}

/** `stt.openai.model` belongs to OpenAI. A provider's fields show only while it is selected. */
export function speechProviderField(key: string) {
  const [group, provider, field] = key.split('.')
  return (group === 'stt' || group === 'tts') && field ? provider : undefined
}
/** The setting that picks the provider for this field's own direction of speech. */
export const speechChooser = (key: string) => (key.startsWith('tts.') ? 'tts.provider' : 'stt.provider')
export function activeSpeechSetting(key: string, provider: unknown) {
  const owner = speechProviderField(key)
  return !owner || (typeof provider === 'string' ? provider.trim().toLowerCase() : '') === owner
}

export type SpeechVoice = { id: string; label: string }
/** The voices of the gateway's ElevenLabs account, or undefined when it can't list them. */
export function elevenLabsVoices(answer: Record<string, unknown>): SpeechVoice[] | undefined {
  if (answer.available === false || !Array.isArray(answer.voices)) return
  const seen = new Set<string>()
  return answer.voices.slice(0, 1000).flatMap((item) => {
    const row = record(item)
    const id = string(row.voice_id)
    if (!id || id.length > 200 || seen.has(id)) return []
    seen.add(id)
    return [{ id, label: (string(row.label) || string(row.name) || id).slice(0, 200) }]
  })
}
