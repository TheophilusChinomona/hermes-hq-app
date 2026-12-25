import { create } from 'zustand'
import { cardEditKey, saveAnswers, saveCardEdit } from './cardEdits'
import { questionId } from './shared/chatCards'
import { lateAnswer, leftUnsent, settledElsewhere, type LateQuestion } from './shared/lateAnswers'
import type { Question } from './shared/types'
import { promptReceiptId } from './shared/questions'
import { update, useHQ } from './store'

const editKey = (late: LateQuestion) => cardEditKey(late, late.card, 'answer')
/** The question's own card in the chat opens with the same words, also after a restart. */
export const stashLate = (late: LateQuestion) =>
  saveAnswers(
    editKey(late),
    late.items.map((item) => item.question),
    late.items.map(lateAnswer),
  )

export const useLate = create<{ late: Record<string, LateQuestion> }>(() => ({ late: {} }))
const drop = (key: string) => {
  if (!useLate.getState().late[key]) return
  useLate.setState(({ late }) => ({
    late: Object.fromEntries(Object.entries(late).filter(([k]) => k !== key)),
  }))
}
export function changeLate(key: string, change: (late: LateQuestion) => LateQuestion) {
  const old = useLate.getState().late[key]
  if (!old) return
  const next = change(old)
  useLate.setState(({ late }) => ({ late: { ...late, [key]: next } }))
  stashLate(next)
}
export function closeLate(key: string) {
  const late = useLate.getState().late[key]
  if (late) saveCardEdit(editKey(late))
  drop(key)
}

// Answers this window is sending. The question goes away because it was answered, not because the Bot gave up.
const answering = new Set<Question>()
/** Questions that closed while their answer was on its way. If it is refused, the words come back. */
const closing = new Map<string, { key: string; left: LateQuestion }>()
/** Mark a question as being answered while `work` runs. A finished answer forgets the kept words. */
export async function whileAnswering<T>(
  q: Question,
  chat: { profile: string; sid?: string },
  work: () => Promise<T>,
): Promise<T> {
  answering.add(q)
  try {
    const result = await work()
    const questions = q.questions?.length ? q.questions.map((item) => item.question.trim()) : [q.title.trim()]
    if (q.type === 'clarify') saveCardEdit(cardEditKey(chat, questionId(questions), 'answer'))
    return result
  } catch (error) {
    const closed = closing.get(q.id)
    if (closed) keepLate(closed.key, closed.left)
    throw error
  } finally {
    answering.delete(q)
    closing.delete(q.id)
  }
}
const sending = (q: Question) =>
  [...answering].some((p) => p.id === q.id && p.type === q.type && p.generation === q.generation)

function keepLate(key: string, left: LateQuestion) {
  const t = useHQ.getState().threads[key]
  if (t?.sid !== left.sid || t.profile !== left.profile || t.prompts.some((q) => q.type === 'clarify')) return
  if (settledElsewhere(t, left)) return saveCardEdit(editKey(left))
  useLate.setState(({ late: all }) => ({ late: { ...all, [key]: left } }))
  // Hermes often settles without saying why. Don't claim an answer that nobody has seen.
  const id = promptReceiptId(left.from)
  if (t.rows.some((row) => row.id === id && row.text === 'Answered on another device'))
    update(key, (now) => ({
      ...now,
      rows: now.rows.map((row) => (row.id === id ? { ...row, text: 'Request closed' } : row)),
    }))
}

export function watchLate() {
  return useHQ.subscribe((state, before) => {
    if (state.threads === before.threads) return
    for (const [key, t] of Object.entries(state.threads)) {
      const old = before.threads[key]
      if (!old || old === t) continue
      const late = useLate.getState().late[key]
      if (late && (late.sid !== t.sid || late.profile !== t.profile)) drop(key)
      else if (late && t.prompts.some((q) => q.type === 'clarify')) {
        // A live question comes first. The words wait in this question's own card.
        drop(key)
        const back = t.prompts.find(
          (q) =>
            q.id === late.id && q.type === 'clarify' && !q.draft && q.generation === late.from.generation,
        )
        if (back)
          useHQ.setState((s) =>
            s.threads[key] !== t
              ? s
              : {
                  threads: {
                    ...s.threads,
                    [key]: {
                      ...t,
                      prompts: t.prompts.map((q) => (q === back ? { ...q, draft: late.from.draft } : q)),
                    },
                  },
                },
          )
      } else if (late && old.rows !== t.rows && settledElsewhere(t, late)) closeLate(key)
      const left = leftUnsent(old, t)
      if (!left) continue
      stashLate(left)
      if (sending(left.from)) closing.set(left.id, { key, left })
      else keepLate(key, left)
    }
  })
}
