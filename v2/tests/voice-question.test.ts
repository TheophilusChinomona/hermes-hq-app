import test from 'node:test'
import assert from 'node:assert/strict'
import { liveQuestion, spokenAnswers, spokenChoice, spokenQuestion } from '../src/shared/voiceQuestion'
import type { Question, Thread } from '../src/shared/types'

const ask = (more: Partial<Question> = {}): Question => ({
  id: 'q1',
  type: 'clarify',
  generation: 1,
  title: 'Which material: oak, brass, or something else?',
  choices: ['Pale oak', 'Brushed brass or steel (Recommended)', 'Something in the catalog'],
  ...more,
})
const thread = (...prompts: Question[]) => ({ sid: 'otto-main', prompts }) as unknown as Thread

test('the voice asks each open question with its choices, in the iPhone’s words', () => {
  assert.equal(
    spokenQuestion(ask()),
    'Before I can go on, I need to know: Which material: oak, brass, or something else? ' +
      'The choices are: Pale oak, Brushed brass or steel, or Something in the catalog.',
  )
  assert.equal(
    spokenQuestion(ask({ title: ' Which\ncity? ', choices: undefined })),
    'Before I can go on, I need to know: Which city?',
  )
  const several = ask({
    questions: [
      { qid: 'a', question: 'Which day?', choices: ['Friday'] },
      { qid: 'b', question: 'Which room?', choices: null },
      { qid: 'c', question: 'Which color?', choices: ['Blue', 'Green'] },
    ] as Question['questions'],
    locked: { b: 'The studio' },
  })
  assert.equal(
    spokenQuestion(several),
    'Before I can go on, I need to know: Which day? The choices are: Friday. And: Which color? The choices are: Blue, or Green.',
  )
  assert.deepEqual(spokenAnswers(several, 'Friday, and green please'), {
    value: '',
    answers: { a: 'Friday', b: 'The studio', c: 'Green' },
  })
})

test('a spoken answer names the choice by its words or its place, and anything else goes as it was said', () => {
  const choices = ['Pale oak', 'Brushed brass or steel', 'Something in the catalog']
  for (const [said, expected] of [
    ['the pale oak.', 'Pale oak'],
    ['I meant the brushed brass or steel one', 'Brushed brass or steel'],
    ['Catalog', 'Something in the catalog'],
    ['The first one', 'Pale oak'],
    ['option two', 'Brushed brass or steel'],
    ['3', 'Something in the catalog'],
    ['the last one', 'Something in the catalog'],
    ['No, I mean whether the store closes early', 'No, I mean whether the store closes early'],
    ['Pale oak and something in the catalog', 'Pale oak and something in the catalog'],
    ['That first one is not what I had in mind', 'That first one is not what I had in mind'],
  ])
    assert.equal(spokenChoice(said, choices), expected, said)
  assert.equal(spokenChoice('  Austin ', []), 'Austin')
  assert.deepEqual(spokenAnswers(ask(), 'the first one'), { value: 'Pale oak' })
})

test('a question that takes only its own choices refuses other words', () => {
  const q = ask({
    questions: [
      { qid: 'a', question: 'Which day?', choices: ['Friday', 'Monday'], closed: true },
    ] as Question['questions'],
  })
  assert.equal(spokenAnswers(q, 'Sometime next month'), undefined)
  assert.deepEqual(spokenAnswers(q, 'Monday'), { value: '', answers: { a: 'Monday' } })
})

test('approvals, verification, expired and unverified questions are never asked by voice', () => {
  const q = ask()
  assert.equal(liveQuestion(thread(q)), q)
  assert.equal(liveQuestion(thread(ask({ minimized: true })))?.id, 'q1')
  assert.equal(liveQuestion(thread(q, ask({ id: 'p1', type: 'approval' }))), undefined)
  for (const more of [
    { type: 'approval' },
    { type: 'secret' },
    { protectedKind: 'code' },
    { reasonAllowed: true },
    { site: 'example.com' },
    { expiresAt: Date.now() - 1 },
  ] as Partial<Question>[])
    assert.equal(liveQuestion(thread(ask(more))), undefined)
  assert.equal(liveQuestion({ ...thread(q), cachedAt: 1 }), undefined)
  assert.equal(liveQuestion({ ...thread(q), readonly: 'Archived' } as unknown as Thread), undefined)
  assert.equal(liveQuestion(undefined), undefined)
})
