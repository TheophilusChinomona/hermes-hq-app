import { get, loadChat, update } from './store'
import { insertReceipt, promptReview } from './shared/questions'
import { whileAnswering } from './lateAnswers'
import type { Question } from './shared/types'

/** Answer a Bot's open question from a live call, through the same reviewed request as the card in chat. */
export async function answerQuestion(
  key: string,
  asked: Question,
  reply: { value: string; answers?: Record<string, string | null>; include?: number[] },
) {
  const t = get().threads[key]
  const review = promptReview(asked)
  const q = t?.prompts.find((p) => promptReview(p) === review)
  if (
    !t?.sid ||
    !q ||
    t.loading ||
    t.promptDisconnected ||
    t.cachedAt ||
    t.readonly ||
    t.error ||
    get().status !== 'online'
  )
    throw Error('This question changed. Answer it in chat.')
  const { sid } = t
  const anchor = t.rows.findLast((r) => !r.pending && !r.delivery)?.id
  try {
    const { receipt } = await whileAnswering(q, t, () =>
      window.hq.call('answer', {
        anchor,
        profile: t.profile,
        id: q.id,
        sid,
        generation: q.generation,
        type: q.type,
        rpc: q.rpc,
        review,
        frame: q.frame,
        ...reply,
      }),
    )
    update(key, (s) =>
      s.sid !== t.sid || s.profile !== t.profile
        ? s
        : {
            ...s,
            ...(receipt ? { rows: insertReceipt(s.rows, receipt, anchor) } : {}),
            prompts: s.prompts.filter((p) => promptReview(p) !== review || p.frame !== q.frame),
          },
    )
  } catch (error) {
    if (!q.rpc) void loadChat(key, true)
    throw error
  }
}
