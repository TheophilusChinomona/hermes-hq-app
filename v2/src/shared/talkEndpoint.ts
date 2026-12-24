import { stopTalk } from './talk'

// Keep the vocabulary and thresholds aligned with TalkEndpointing.swift.
const polishWords = new Set('się że jest nie czy jak ale oraz który która które żeby bo mam proszę dzisiaj jutro wszystko dla przez jeśli jeżeli teraz cześć dzięki gdzie kiedy dlaczego ile kto pokaż sprawdź ustaw włącz wyłącz otwórz znajdź powiedz mnie mój moja moje jego jej też jeszcze już tylko bardzo dobrze dziękuję tak więc czyli'.split(' '))
const englishWords = new Set('the and is are you what how can could would should please this that with for it\'s my of have has does did will tell show set turn when where which who why me your about from then but or not'.split(' '))
const englishTrailing = new Set('a about actually after ah an and as at because before but by cause er erm for from hmm if in into is like mm my of on or our so than that the their then to uh um unless until was what when where which while with your'.split(' '))
const polishTrailing = new Set('i a albo ale czy że żeby aby bo ponieważ gdyż oraz lub czyli więc jeśli jeżeli gdy kiedy jak jako niż choć chociaż zanim dopóki podczas natomiast zatem który która które którego której którym którą których gdzie kto czyj dlaczego no to yy yyy yyyy ee eee eeee hmm mm mhm znaczy jakby w we z ze na do od o u po za przez przy dla bez pod nad przed między obok wśród wobec według około przeciw mój moja moje mojego mojej twój twoja twoje jego jej ich nasz nasza nasze wasz ten ta te tego tej tych tym taki taka takie'.split(' '))
const englishOpeners = new Set('are call can check could did do does find give how is open play read remind search send set should show start tell turn was what when where which who why will would'.split(' '))
const polishOpeners = new Set('czy jak co gdzie kiedy dlaczego ile który która które kto jaki jaka jakie pokaż sprawdź ustaw włącz wyłącz otwórz zamknij znajdź wyszukaj przypomnij powiedz daj podaj uruchom wyślij zadzwoń odtwórz zagraj przeczytaj zrób dodaj usuń przełącz zacznij zatrzymaj napisz stwórz utwórz wyświetl przejdź zapisz opowiedz wytłumacz wyjaśnij'.split(' '))

export type TalkTiming = { fixed?: number; short: number; long: number; dictation: number }

/** The longest dictation in seconds. 0 means no limit, and a missing or unreadable value means 120. */
export function dictationLimit(voice: Record<string, unknown>) {
  const raw = voice.max_recording_seconds
  const seconds = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return 120
  return seconds <= 0 ? 0 : Math.min(600, Math.max(1, seconds))
}

export function talkTiming(voice: Record<string, unknown>): TalkTiming {
  const limit = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.min(10000, Math.max(100, value)) : fallback
  const seconds = voice.silence_duration
  const fixed = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 && seconds !== 3
    ? Math.min(seconds, 60) * 1000 : undefined
  const short = limit(voice.endpoint_ms, 600)
  return {
    fixed, short, long: Math.max(short, limit(voice.endpoint_max_ms, 1400)),
    dictation: dictationLimit(voice),
  }
}

export function isPolish(text: string, preferred = navigator.language) {
  if (/[ąćęłńóśźż]/iu.test(text)) return true
  const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []
  const score = words.filter(w => polishWords.has(w)).length - words.filter(w => englishWords.has(w)).length
  return score === 0 ? /^pl/i.test(preferred) : score > 0
}

export function talkHold(transcript: string, timing: TalkTiming, preferred = navigator.language) {
  if (timing.fixed) return timing.fixed
  const text = transcript.trim()
  if (!text) return 1250
  const words = text.toLowerCase().replace(/[’']s\b/g, '').match(/[\p{L}\p{N}']+/gu)
  if (!words || stopTalk(text) || /[,;:\-–—…]$/.test(text)) return timing.long
  const polish = isPolish(text, preferred)
  if ((polish ? polishTrailing : englishTrailing).has(words.at(-1)!)) return timing.long
  return /[.!?。！？]["'”’)\]]*$/.test(text) || (polish ? polishOpeners : englishOpeners).has(words[0])
    ? timing.short : timing.long
}
