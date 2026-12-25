import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyThread, eventIn } from '../src/shared/messages'
import { clarifyMessage } from '../src/shared/cardActions'
import { decisionMark } from '../src/shared/conversationText'
import { lateAnswer, leftUnsent, settledElsewhere } from '../src/shared/lateAnswers'
import { questionId } from '../src/shared/chatCards'
import type { Message, Question, Thread } from '../src/shared/types'

const question = (patch: Partial<Question> = {}): Question => ({
  id: 'p1',
  type: 'clarify',
  generation: 1,
  title: 'Which day?',
  choices: ['Friday', 'Monday'],
  draft: { answer: 'Friday, after lunch', answers: {}, picks: {} },
  ...patch,
})
const thread = (prompts: Question[], patch: Partial<Thread> = {}): Thread => ({
  ...emptyThread('otto', 'chat-1'),
  sid: 'chat-1',
  prompts,
  ...patch,
})
const settle = (t: Thread): Thread =>
  eventIn(t, {
    kind: 'chat',
    profile: 'otto',
    sid: 'chat-1',
    type: 'clarify.settled',
    payload: { prompt_id: 'p1' },
    generation: 1,
  } as Parameters<typeof eventIn>[1])

test('Typed words survive the Bot giving up on its question', () => {
  const t = thread([question()])
  const late = leftUnsent(t, settle(t))!
  assert.equal(late.card, questionId(['Which day?']))
  assert.deepEqual(late.items.map(lateAnswer), ['Friday, after lunch'])
  const text = clarifyMessage(
    late.card,
    late.items.map((item) => ({ question: item.question, answer: lateAnswer(item) })),
  )
  assert.equal(
    text,
    `[Hermes HQ question ${late.card}: answer]\nMy answer to the question you asked earlier, which went unanswered:\n\nQ: Which day?\nA: Friday, after lunch`,
  )
  assert.equal(decisionMark(text)?.id, late.card)
})
test('Nothing is kept for an untouched, replaced or still open question, or for another chat', () => {
  const t = thread([question()])
  const bare = thread([question({ draft: undefined })])
  assert.equal(leftUnsent(bare, { ...bare, prompts: [] }), undefined)
  assert.equal(
    leftUnsent(t, { ...t, prompts: [question({ title: 'Which week?', draft: undefined })] }),
    undefined,
  )
  assert.equal(leftUnsent(t, { ...t, running: true }), undefined)
  assert.equal(leftUnsent(t, { ...t, sid: 'chat-2', prompts: [] }), undefined)
  const approval = thread([question({ type: 'approval' })])
  assert.equal(leftUnsent(approval, { ...approval, prompts: [] }), undefined)
})
test('Several questions keep picks and words, without the answers Hermes already holds', () => {
  const t = thread([
    question({
      title: '',
      questions: [
        { qid: 'a', question: 'Which day?' },
        { qid: 'b', question: 'Which colors?', choices: ['Blue (Recommended)', 'Green'], multi_select: true },
        { qid: 'c', question: 'Where?' },
      ] as Question['questions'],
      locked: { a: 'Friday' },
      draft: { answer: '', answers: { a: 'Friday', b: 'Lilac' }, picks: { b: ['Blue (Recommended)'] } },
    }),
  ])
  const late = leftUnsent(t, { ...t, prompts: [] })!
  assert.equal(late.card, questionId(['Which day?', 'Which colors?', 'Where?']))
  assert.deepEqual(late.items.map(lateAnswer), ['Blue, Lilac', ''])
})
test('A question answered on another device needs no late answer', () => {
  const t = thread([question()])
  const late = leftUnsent(t, { ...t, prompts: [] })!
  const row = (result: unknown): Message => ({
    id: 'row:4',
    role: 'tool',
    name: 'clarify',
    text: '',
    time: 1,
    args: JSON.stringify({ question: 'Which day?' }),
    result: JSON.stringify(result),
  })
  assert.equal(settledElsewhere(t, late), false)
  assert.equal(
    settledElsewhere(
      {
        ...t,
        rows: [row({ question: 'Which day?', user_response: '', timed_out: true, status: 'expired' })],
      },
      late,
    ),
    false,
  )
  assert.equal(
    settledElsewhere(
      { ...t, rows: [row({ responses: [{ question: 'Which day?', user_response: 'Monday' }] })] },
      late,
    ),
    true,
  )
  const mine = (delivery?: Message['delivery']): Message => ({
    id: 'm',
    role: 'user',
    text: 'Monday',
    time: 2,
    delivery,
    decision: { kind: 'question', id: late.card, choice: 'answer' },
  })
  assert.equal(settledElsewhere({ ...t, rows: [mine()] }, late), true)
  assert.equal(settledElsewhere({ ...t, rows: [mine('failed')] }, late), false)
})
