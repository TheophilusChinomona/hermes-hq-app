import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AnswerBook } from '../electron/answers'
import { supplementDisplay } from '../electron/displayHistory'
import { cardChoices, cardMessage } from '../src/shared/cardActions'
import { cardsFor, questionCallSources, questionId, reviewDetails } from '../src/shared/chatCards'
import { toMessages } from '../src/shared/messages'
import {
  losesAnswers,
  outcome,
  pendingClarifyCall,
  promptReview,
  visibleQuestions,
} from '../src/shared/questions'
import type { Question } from '../src/shared/types'

const profile = 'jasper',
  sid = 'studio',
  question = 'Which finish?'
function ask(row_id: number, title = question) {
  return toMessages([
    {
      row_id,
      role: 'tool',
      name: 'ask_to_act',
      tool_call_id: 'same',
      args: { question: title, choices: ['Brass', 'Copper'] },
      content: '{"ok":true}',
    },
  ])[0]
}

test('saved dismissals follow the exact card in one conversation and retain only a fingerprint', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hq-question-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let home = 'original'
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  }
  const open = () =>
    new AnswerBook(root, cipher, () => home, {
      answer: async () => {
        throw Error('A finished card cannot answer a live request.')
      },
    })
  const first = ask(12),
    repeat = ask(13)
  const args = { profile, sid, source: first.id, review: reviewDetails(cardsFor(first)[0]) }
  open().dismissCard(args)
  open().dismissCard(args)
  assert.match(readFileSync(join(root, 'dismissed-questions.bin'), 'utf8'), /^\["[a-f0-9]{64}"\]$/)
  const book = open()
  assert.deepEqual(
    book.rows(profile, sid, [first, repeat], false).map((m) => !!m.questionDismissed),
    [true, false],
  )
  assert.equal(book.rows('ivy', sid, [first], false)[0].questionDismissed, undefined)
  assert.equal(book.rows(profile, 'garden', [first], false)[0].questionDismissed, undefined)
  assert.equal(book.rows(profile, sid, [ask(12, 'What time?')], false)[0].questionDismissed, undefined)
  home = 'recreated'
  assert.equal(book.rows(profile, sid, [first], false)[0].questionDismissed, undefined)
  const live = { ...repeat, id: 'live' }
  book.dismissCard({ ...args, source: questionCallSources([first, live]).get(live)! })
  assert.deepEqual(
    open()
      .rows(profile, sid, [first, repeat], false)
      .map((m) => !!m.questionDismissed),
    [false, true],
  )
  book.dismissCard(args)
  assert.deepEqual(
    open()
      .rows(profile, sid, [first, repeat, ask(14)], false)
      .map((m) => !!m.questionDismissed),
    [true, true, false],
  )
  book.clear()
  assert.equal(open().rows(profile, sid, [first], false)[0].questionDismissed, undefined)
})

test('sequential live requests may settle together without reopening the skipped question', () => {
  const questions = [{ question }, { question: 'When?' }]
  const tool = { role: 'tool', name: 'clarify', tool_call_id: 'sequential', args: { questions } }
  const [row] = toMessages([tool])
  const receipts = questions.map(({ question }, i) => {
    const q: Question = { type: 'clarify', title: question, id: String(i), generation: 1 }
    const dismissedCall = pendingClarifyCall([{ ...row, pending: true }], q)
    assert.equal(dismissedCall, tool.tool_call_id)
    return outcome(q, {
      profile,
      sid,
      id: q.id,
      generation: 1,
      type: q.type,
      review: promptReview(q),
      value: '',
      dismiss: true,
      dismissedCall,
    })!
  })
  const [skipped, next] = questions.map(({ question }) => ({
    question,
    status: 'skipped',
    user_response: null,
  }))
  const answered = { ...next, status: 'answered', user_response: 'Noon' }
  const result = { ...row, result: JSON.stringify({ responses: [skipped, answered] }) }
  assert.deepEqual(visibleQuestions([receipts[0], result], []), [receipts[0]])
  const both = { ...row, result: JSON.stringify({ responses: [skipped, next] }) }
  assert.deepEqual(visibleQuestions([...receipts, both], []), receipts)
  assert.deepEqual(visibleQuestions([receipts[0], both], []), [receipts[0], both])
  const timedOut = {
    ...row,
    result: JSON.stringify({ outcome: 'timed_out', responses: [skipped, { ...next, status: 'unanswered' }] }),
  }
  assert.deepEqual(visibleQuestions([receipts[0], timedOut], []), [receipts[0], timedOut])
  assert.deepEqual(cardsFor(timedOut)[0].data.questions, ['When?'])
})

test('a partial clarification has one stable ID and only unanswered questions are offered again', () => {
  const tool = { role: 'tool', name: 'clarify', tool_call_id: 'meeting' }
  const responses = [
    { question, status: 'answered', user_response: ['Copper', 'Brass'], extra: 'private' },
    { question: 'When?', status: 'unanswered', user_response: null },
  ]
  const [row] = supplementDisplay(toMessages([tool]), [
    { ...tool, content: JSON.stringify({ responses, hidden: 'private' }) },
  ])
  assert.doesNotMatch(JSON.stringify(row), /private/)
  const [card] = cardsFor(row)
  assert.equal(card.fixedId, questionId([question, 'When?']))
  assert.equal(card.title, 'When?')
  assert.match(card.body!, /Copper, Brass/)
  const reply = cardMessage(card, card.fixedId!, cardChoices(card)[0], 'Noon')
  assert.match(reply, /Q: When\?\nA: Noon$/)
  assert.doesNotMatch(reply, /finish|Copper/)
  const [settled] = cardsFor({ ...row, result: JSON.stringify({ responses: responses.slice(0, 1) }) })
  assert.deepEqual(cardChoices(settled), [])
})

test('a live dismissal absorbs at most one matching tool and leaves unrelated results visible', () => {
  const q: Question = { type: 'clarify', title: question, id: 'request', generation: 1 }
  const args = {
    profile,
    sid,
    id: q.id,
    generation: q.generation,
    type: q.type,
    review: promptReview(q),
    value: '',
    dismiss: true,
  }
  const [tool] = toMessages([
    {
      role: 'tool',
      name: 'clarify',
      tool_call_id: 'same',
      args: { question },
      content: '{"status":"cancelled"}',
    },
  ])
  const pending = { ...tool, pending: true }
  assert.equal(pendingClarifyCall([pending, pending], q), undefined)
  const receipt = outcome(q, { ...args, dismissedCall: pendingClarifyCall([pending], q) })!
  const repeat = { ...tool, id: 'later' }
  assert.deepEqual(visibleQuestions([receipt, pending], []), [receipt])
  const parallel = { ...pending, callId: 'parallel' }
  assert.deepEqual(visibleQuestions([receipt, parallel, pending], []), [receipt, parallel])
  assert.deepEqual(visibleQuestions([receipt, tool, repeat], []), [receipt, repeat])
  assert.deepEqual(visibleQuestions([tool, receipt], []), [receipt])
  const reconnected = outcome(q, args)!
  assert.deepEqual(visibleQuestions([reconnected, tool], []), [reconnected])
  const timeout = { ...tool, result: '{"status":"timed_out"}' }
  assert.deepEqual(visibleQuestions([timeout, reconnected], []), [timeout, reconnected])
  for (const other of [
    { ...tool, callId: 'different' },
    { ...tool, toolFailed: true },
    { ...tool, result: '{"answer":"Yes"}' },
  ]) {
    assert.deepEqual(visibleQuestions([receipt, other], []), [receipt, other])
  }
})

import { applyDismissals, dismissalDigest, questionDigests } from '../src/shared/questionDismissals'
import { emptyThread } from '../src/shared/messages'

test('the phone and Mac share a stable physical question digest, bounded to the Bot and chat', () => {
  const rows = toMessages([
    { role: 'assistant', row_id: 77, tool_calls: [{ id: 'same' }] },
    {
      role: 'tool',
      row_id: 78,
      tool_call_id: 'same',
      name: 'ask_to_act',
      content: '{"ok":true}',
      args: { question, choices: ['Brass', 'Copper'] },
    },
  ])
  const row = rows.at(-1)!
  const digest = '769dd6edf5188383f40d1f999d2439a6caf819298a0c1acd08106c5cdf9310cc'
  assert.equal(dismissalDigest('ivy', 'studio/one', row), digest)
  const [compact] = supplementDisplay(
    [ask(78)],
    [
      { role: 'assistant', row_id: 77, tool_calls: [{ id: 'same' }] },
      { role: 'tool', row_id: 78, tool_call_id: 'same', name: 'ask_to_act', content: '{"ok":true}' },
    ],
  )
  assert.equal(dismissalDigest('ivy', 'studio/one', compact), digest)
  assert.notEqual(
    dismissalDigest('ivy', 'studio/one', { ...row, questionSource: 'stored-call-77-1' }),
    digest,
  )
  assert.notEqual(
    dismissalDigest('ivy', 'studio/one', { ...ask(78, 'When?'), questionSource: row.questionSource }),
    digest,
  )
  assert.equal(
    dismissalDigest('ivy', 'studio/one', { ...ask(78), id: 'local-1', questionSource: undefined }),
    undefined,
  )
  const thread = { ...emptyThread('ivy'), sid: 'live', storedId: 'studio/one', rows }
  const known = new Set(questionDigests([digest, digest, 'credentials', 'f'.repeat(63), {}]))
  assert.deepEqual([...known], [digest])
  assert.ok(applyDismissals(thread, known).rows.at(-1)?.questionDismissed)
  assert.equal(applyDismissals({ ...thread, profile: 'other' }, known).rows, rows)
  assert.equal(applyDismissals({ ...thread, storedId: 'other' }, known).rows, rows)
})

test('dismissing asks first only when several questions already hold an answer', () => {
  const q = {
    questions: [
      { qid: 'a', question: 'Color?' },
      { qid: 'b', question: 'Day?' },
    ],
  }
  const empty = { answers: {}, picks: {} }
  assert.equal(losesAnswers(q, empty), false)
  assert.equal(losesAnswers(q, { answers: { a: '  ' }, picks: { b: [] } }), false)
  assert.equal(losesAnswers(q, { answers: { b: 'Friday' }, picks: {} }), true)
  assert.equal(losesAnswers(q, { answers: {}, picks: { a: ['Blue'] } }), true)
  assert.equal(losesAnswers({ ...q, locked: { a: 'Blue' } }, empty), true)
  assert.equal(losesAnswers({ questions: [q.questions[0]] }, { answers: { a: 'Blue' }, picks: {} }), false)
})
