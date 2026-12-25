import type { Question, Thread } from './types'

// Only ordinary single clarifications can use speech. Approvals, verification,
// secrets, and multi-part requests keep their complete review in Chat.
export function talkQuestion(thread: Thread, now = Date.now()): Question | undefined {
  const q = thread.prompts[0]
  if (
    thread.prompts.length !== 1 ||
    !thread.sid ||
    thread.cachedAt ||
    thread.loading ||
    thread.promptDisconnected ||
    thread.readonly ||
    thread.error ||
    q.type !== 'clarify' ||
    q.protectedKind ||
    q.targets ||
    q.questions ||
    q.multi ||
    q.reasonAllowed ||
    q.site ||
    q.minimized ||
    (q.expiresAt != null && q.expiresAt <= now)
  )
    return
  return q
}

// Keep whole-utterance commands in sync with HermesKit/Voice/TalkStopWord.
// A request like “stop the job” must reach the Bot as a normal turn.
const commands = new Set([
  'stop',
  'stop listening',
  'stop it',
  'stop please',
  'please stop',
  'stop stop',
  'that is all',
  'that s all',
  'never mind',
  'nevermind',
  'end conversation',
  'end the conversation',
  'goodbye',
  'good bye',
  'bye',
  'cancel',
])
const plain = (input: string) =>
  input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim()
/** `phrases` replaces the usual list. An empty one means “stop” is only a message. */
export function stopTalk(input: string, phrases?: string[]) {
  const list = phrases ? new Set(phrases.map(plain).filter(Boolean)) : commands
  const phrase = plain(input)
  return list.has(phrase) || list.has(phrase.replace(/^(?:hey hermes|hermes|ok|okay|hey) /, ''))
}
/** `voice.stop_phrases` of a Bot. Undefined when it is unset or still Hermes' own default. */
export function stopPhrases(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' && !Array.isArray(raw)) return
  const phrases = (Array.isArray(raw) ? raw : [raw])
    .filter((entry) => typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry)))
    .map((entry) => String(entry).trim())
    .filter(Boolean)
  return phrases.length === 1 && phrases[0].toLowerCase() === 'stop' ? undefined : phrases
}

export type WordFix = { heard: string; meant: string }
export function addWordFix(fixes: WordFix[], entry: WordFix) {
  const heard = entry.heard.trim(),
    meant = entry.meant.trim()
  if (!heard || !meant || heard === meant || Math.max(heard.length, meant.length) > 100) return fixes
  return [{ heard, meant }, ...fixes.filter((f) => f.heard.toLowerCase() !== heard.toLowerCase())].slice(
    0,
    200,
  )
}
/** Changes one correction where it stands. The words it now hears replace any other correction for them. */
export function editWordFix(fixes: WordFix[], index: number, entry: WordFix) {
  const [next] = addWordFix([], entry)
  if (!next || !fixes[index]) return fixes
  return fixes.flatMap((f, i) =>
    i === index ? [next] : f.heard.toLowerCase() === next.heard.toLowerCase() ? [] : [f],
  )
}
// Only whole words in newly recognized audio. Treat both halves literally,
// prefer the longest phrase, and never replace part of a previous correction.
export function fixDictation(input: string, fixes: WordFix[]) {
  if (!fixes?.length) return input
  const byName = new Map<string, string>()
  for (const fix of fixes.slice(0, 200)) {
    const heard = fix.heard?.trim().toLowerCase(),
      meant = fix.meant?.trim()
    if (
      !heard ||
      !meant ||
      heard.length > 100 ||
      meant.length > 100 ||
      /[\r\n\0]/.test(heard + meant) ||
      byName.has(heard)
    )
      continue
    byName.set(heard, meant)
  }
  if (!byName.size) return input
  const alternatives = [...byName.keys()]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))
  const pattern = new RegExp(
    '(?<![\\p{L}\\p{M}\\p{N}_])(?:' + alternatives.join('|') + ')(?![\\p{L}\\p{M}\\p{N}_])',
    'giu',
  )
  return input.replace(pattern, (word) => byName.get(word.toLowerCase()) ?? word).slice(0, 40000)
}
