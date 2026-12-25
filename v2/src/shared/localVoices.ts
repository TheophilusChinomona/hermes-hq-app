// Which of this Mac's voices reads a reply. Keep the rules aligned with TalkPhoneVoice.swift.
export type LocalVoice = Pick<SpeechSynthesisVoice, 'voiceURI' | 'name' | 'lang' | 'default' | 'localService'>

export const languageBase = (language: string) =>
  language.toLowerCase().replaceAll('_', '-').split('-')[0] || 'en'
const tag = (language: string) => language.toLowerCase().replaceAll('_', '-')

/** 1 default, 2 enhanced, 3 premium, as System Settings names them. */
export function voiceQuality({ name = '', voiceURI = '' }: Pick<LocalVoice, 'name' | 'voiceURI'>) {
  const text = name + ' ' + voiceURI
  return /\bpremium\b/i.test(text) ? 3 : /\benhanced\b/i.test(text) ? 2 : 1
}
// macOS lists its novelty voices with the others. None of them is ever picked for a person.
const novelty = new Set([
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'good news',
  'jester',
  'organ',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
])
export const noveltyVoice = ({ name }: Pick<LocalVoice, 'name'>) =>
  novelty.has((name ?? '').trim().toLowerCase())

/** "pt" is Brazil's and "zh" China's unless the reply's script says otherwise. */
function homeRegion(language: string) {
  try {
    const { language: base, region } = new Intl.Locale(language.replaceAll('_', '-')).maximize()
    return region && base.toLowerCase() + '-' + region.toLowerCase()
  } catch {
    return undefined
  }
}
/** The best installed voice for a language: quality first, then a region the person uses, then the
 * language's own. */
export function bestVoice<T extends LocalVoice>(
  voices: T[],
  language: string,
  preferred: readonly string[],
): T | undefined {
  const wanted = languageBase(language)
  const regions = preferred.map(tag).filter((id) => languageBase(id) === wanted)
  const home = homeRegion(language)
  const score = (voice: T) => {
    const at = regions.indexOf(tag(voice.lang))
    return voiceQuality(voice) * 100 + (at >= 0 ? 50 - Math.min(at, 20) : tag(voice.lang) === home ? 25 : 0)
  }
  return voices
    .filter((v) => v.localService && v.lang && !noveltyVoice(v) && languageBase(v.lang) === wanted)
    .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))[0]
}

/** The Mac's default voice. Chromium can call a novelty voice the default, and nobody chose that one. */
export function usualVoice<T extends LocalVoice>(voices: T[], preferred: readonly string[]): T | undefined {
  const usual = voices.find((v) => v.localService && v.default)
  if (usual && !noveltyVoice(usual)) return usual
  return bestVoice(voices, preferred[0] ?? 'en', preferred) ?? usual ?? voices.find((v) => v.localService)
}

/** The picked voice reads its own language, and the Mac's own voice reads the person's. Any other language gets the
 * best voice that speaks it. Without one the usual voice reads on. */
export function voiceFor<T extends LocalVoice>(
  voices: T[],
  chosen: string,
  language: string | undefined,
  preferred: readonly string[],
): T | undefined {
  const local = voices.filter((v) => v.localService)
  const picked = local.find((v) => v.voiceURI === chosen)
  const usual = picked ?? usualVoice(local, preferred)
  if (!language || !usual?.lang || languageBase(usual.lang) === languageBase(language)) return usual
  return bestVoice(local, language, preferred) ?? usual
}

/** Whether any installed voice speaks something else than the usual one. Otherwise the language never matters. */
export const manyLanguages = (voices: LocalVoice[]) =>
  new Set(voices.filter((v) => v.localService && v.lang).map((v) => languageBase(v.lang))).size > 1

/** Only default voices speak the person's language, so System Settings has a better one to download. */
export const suggestsBetterVoice = (voices: LocalVoice[], preferred: readonly string[]) => {
  const best = bestVoice(voices, languageBase(preferred[0] ?? 'en'), preferred)
  return !best || voiceQuality(best) < 2
}
