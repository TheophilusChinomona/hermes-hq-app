import { cardsFor, questionId, words } from './chatCards'
import { bareChoice } from './questions'
import type { Question, Thread } from './types'

// A Bot can stop waiting for an answer while it is being typed: its time ran out, the reply was stopped, or the chat
// reconnected. The question then stays here with those words, and Send puts them in the chat as a message.
export type LateItem = {
  qid: string
  question: string
  choices: string[]
  multi: boolean
  closed: boolean
  picks: string[]
  text: string
}
export type LateQuestion = {
  id: string
  profile: string
  sid: string
  card: string
  items: LateItem[]
  from: Question
  minimized?: boolean
}

const items = (q: Question): LateItem[] => {
  const draft = q.draft ?? { answer: '', answers: {}, picks: {} }
  if (!q.questions?.length)
    return [
      {
        qid: q.id,
        question: q.title,
        choices: q.choices ?? [],
        multi: !!q.multi,
        closed: false,
        picks: draft.picks[q.id] ?? [],
        text: draft.answer,
      },
    ]
  // An answer the gateway already holds is not sent twice.
  return q.questions
    .filter((item) => !Object.hasOwn(q.locked ?? {}, item.qid))
    .map((item) => ({
      qid: item.qid,
      question: item.question,
      choices: item.choices ?? [],
      multi: !!item.multi_select,
      closed: !!item.closed,
      picks: draft.picks[item.qid] ?? [],
      text: draft.answers[item.qid] ?? '',
    }))
}
export const lateAnswer = (item: LateItem) =>
  [...item.picks.map(bareChoice), item.text.trim()].filter(Boolean).join(', ')

/** The question that just left this chat with something typed or picked, if any. */
export function leftUnsent(old: Thread, next: Thread): LateQuestion | undefined {
  if (old.prompts === next.prompts || !old.sid || old.sid !== next.sid || old.profile !== next.profile) return
  const gone = old.prompts.find(
    (q) =>
      q.type === 'clarify' &&
      !next.prompts.some((p) => p.id === q.id && p.type === q.type) &&
      items(q).some(lateAnswer),
  )
  if (!gone) return
  const questions = gone.questions?.length
    ? gone.questions.map((item) => item.question.trim())
    : [gone.title.trim()]
  return {
    id: gone.id,
    profile: old.profile,
    sid: old.sid,
    card: questionId(questions),
    items: items(gone),
    from: gone,
    minimized: gone.minimized,
  }
}
/** The transcript has this question with nothing left to answer, for example because another device answered it. */
export function settledElsewhere(t: Thread, late: LateQuestion) {
  for (let i = t.rows.length - 1; i >= 0; i--) {
    const row = t.rows[i]
    if (row.role === 'user' && row.decision?.id === late.card && row.delivery !== 'failed') return true
    if (row.role !== 'tool' || row.name !== 'clarify') continue
    const card = cardsFor(row).find((card) => card.kind === 'clarify' && card.fixedId === late.card)
    if (card) return !!card.readOnly || !words(card.data.questions).length
  }
  return false
}
