// A Bot's question during a live call. The voice asks it and the next spoken request answers it.
// Keep the wording and choice matching in sync with HermesKit/Voice/VoiceQuestion.
import { bareChoice } from './questions'
import type { Question, Thread } from './types'

type Part = { qid?: string; question: string; choices: string[]; closed?: boolean }
const collapse = (text: string) => text.replace(/\s+/gu, ' ').trim()
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

/** Approvals, verification and secrets keep their full review in chat. */
export function liveQuestion(thread?: Thread): Question | undefined {
  const q = thread?.prompts[0]
  if (!q || !thread.sid || thread.readonly || thread.cachedAt || thread.error) return
  if (thread.prompts.some((p) => p.type !== 'clarify')) return
  if (q.protectedKind || q.targets || q.operation || q.reasonAllowed || q.site) return
  if (q.expiresAt != null && q.expiresAt <= Date.now()) return
  return openParts(q).length ? q : undefined
}

function openParts(q: Question): Part[] {
  const parts: Part[] = q.questions?.length
    ? q.questions
        .filter((item) => !Object.hasOwn(q.locked ?? {}, item.qid))
        .map((item) => ({ ...item, choices: item.choices ?? [] }))
    : [{ question: q.title, choices: q.choices ?? [] }]
  return parts.map((part) => ({
    ...part,
    choices: part.choices.map((c) => collapse(bareChoice(c))).filter(Boolean),
  }))
}

export function spokenQuestion(q: Question) {
  const asked = openParts(q).map(({ question, choices }) => {
    const words = collapse(question)
    if (!choices.length) return words
    const list =
      choices.length === 1 ? choices[0] : choices.slice(0, -1).join(', ') + ', or ' + choices.at(-1)
    return words + ' The choices are: ' + list + '.'
  })
  return 'Before I can go on, I need to know: ' + asked.join(' And: ')
}

/** The choice that was named, by its words or its place in the list. Otherwise what was said. */
export function spokenChoice(said: string, choices: string[]) {
  const words = collapse(said)
  const heard = plain(words)
  if (!choices.length || !heard) return words
  const within = (outer: string, inner: string) => (' ' + outer + ' ').includes(' ' + inner + ' ')
  const named = choices.filter((choice) => {
    const name = plain(choice)
    return !!name && (within(heard, name) || ([...heard].length >= 4 && within(name, heard)))
  })
  if (named.length === 1) return named[0]
  if (named.length) return words
  const spoken = heard.split(' ')
  if (spoken.length > 4) return words
  if (spoken.includes('last')) return choices.at(-1)!
  const ordinals = ['first', 'second', 'third', 'fourth', 'fifth']
  const numbers = ['one', 'two', 'three', 'four', 'five']
  const counting = spoken.length === 1 || ['option', 'number', 'choice'].some((word) => spoken.includes(word))
  const hits = choices
    .slice(0, ordinals.length)
    .filter(
      (_, i) =>
        spoken.includes(ordinals[i]) ||
        spoken.includes(String(i + 1)) ||
        (counting && spoken.includes(numbers[i])),
    )
  return hits.length === 1 ? hits[0] : words
}

/** Undefined when a question takes only its own choices and none was named. */
export function spokenAnswers(
  q: Question,
  said: string,
): { value: string; answers?: Record<string, string | null> } | undefined {
  const parts = openParts(q)
  const replies = parts.map((part) => spokenChoice(said, part.choices))
  if (parts.some((part, i) => !replies[i] || (part.closed && !part.choices.includes(replies[i])))) return
  if (!q.questions?.length) return { value: replies[0] }
  return {
    value: '',
    answers: { ...q.locked, ...Object.fromEntries(parts.map((part, i) => [part.qid!, replies[i]])) },
  }
}
