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
export function stopTalk(input: string) {
  const phrase = input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim()
  return commands.has(phrase.replace(/^(?:hey hermes|hermes|ok|okay|hey) /, ''))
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
