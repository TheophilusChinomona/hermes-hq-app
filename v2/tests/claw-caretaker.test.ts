import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import type { AskSession } from '../electron/claw/page'
import { decoded, suggestedName } from '../electron/claw/transfers'
import { meetingFilters } from '../electron/claw/meetings'

const secret = '  private-green  '
test('Questions preserve private whitespace, multiple choices and line answers without revealing defaults or raw option values', async () => {
  const record = {
    id: 'q',
    agentId: 'main',
    questions: [
      {
        questionId: 'key',
        secretStore: { name: 'Printer', allowedHosts: ['ink.test'] },
        question: 'Enter a key',
        defaultAnswers: [secret],
      },
      {
        questionId: 'options',
        question: 'Paper',
        multiSelect: true,
        options: [
          { label: 'Letter', value: 'secret-option' },
          { label: 'A4', value: 'a4' },
        ],
        defaultAnswers: ['secret-option'],
        isOther: true,
        answerFormat: 'lines',
      },
      { questionId: 'note', question: 'Ink', presentation: 'form' },
      { questionId: 'skip', question: 'Optional', allowEmpty: true },
    ],
  }
  let pending = true
  const a = workbench({
    'question.list': () => ({ items: pending ? [{ question: record }] : [] }),
    'question.get': () => record,
    'question.resolve': () => {
      pending = false
      return { ok: true }
    },
  })
  const view = await a.visit(await a.open('questions'), 'Open question')
  assert.doesNotMatch(JSON.stringify(view), /private-green|secret-option/)
  const values = { answer0: secret, answer1: 'A3\n A5 ', answer2: '  blue ' }
  await assert.rejects(a.review(view, 'Submit answers', { ...values, hosts: '*.test' }), /exact hostnames/)
  const review = await a.review(view, 'Submit answers', values)
  assert.equal(review.sensitive, true)
  assert.doesNotMatch(JSON.stringify(review), /private-green|secret-option/)
  await a.confirm(view, review.token)
  assert.deepEqual(a.sent('question.resolve'), [
    {
      id: 'q',
      answers: {
        answers: { key: [secret], options: ['secret-option', 'A3', 'A5'], note: ['  blue '], skip: [] },
      },
      secretStoreAllowedHosts: ['ink.test'],
    },
  ])
})
test('Questions cannot be resolved after a changed option, expiry or a different answer', async () => {
  const row = {
    id: 'q',
    expiresAtMs: Date.now() + 60000,
    questions: [{ questionId: 'letter', question: 'Paper', allowEmpty: true }],
  }
  const a = workbench({ 'question.list': () => ({ items: [row] }), 'question.resolve': () => ({ ok: true }) })
  const view = await a.visit(await a.open('questions'), 'Open question')
  row.questions[0].question = 'Ink'
  await assert.rejects(a.apply(view, 'Submit answers', { answer0: 'red' }), /changed/)
  row.expiresAtMs = 1
  await assert.rejects(a.apply(view, 'Dismiss question'), /no longer/)
  assert.deepEqual(a.sent('question.resolve'), [])
})
test('Caretaker sessions remember only the most recent eight IDs and titles, protect secret replies and keep hosted step types', async () => {
  let list: AskSession[] = []
  const a = workbench(
    {
      'openclaw.chat': ({ sessionId, message, wizardAnswer, reset }) =>
        reset
          ? { reply: 'Welcome' }
          : wizardAnswer
            ? { reply: 'Confirmed' }
            : message
              ? {
                  reply: 'Received ' + message,
                  sessionId,
                  step: {
                    id: 'colors',
                    type: 'multiselect',
                    options: [
                      { label: 'Blue', value: { id: 1 } },
                      { label: 'Black', value: false },
                    ],
                  },
                }
              : { sensitive: true, sessionTitle: 'Printer', reply: 'Key please' },
      'openclaw.chat.history': () => ({ turns: [{ role: 'user', text: secret, sensitive: true }] }),
      'openclaw.changes.list': () => ({
        entries: [{ summary: 'Added device', changedPaths: ['devices'] }],
        nextCursor: 'one',
      }),
    },
    {
      ask: {
        read: () => list,
        save: (items) => {
          list = structuredClone(items)
        },
      },
    },
  )
  let page = await a.apply(await a.open('custodian'), 'New session')
  const sessionId = list[0].id
  assert.match(sessionId, /^hq-custodian-/)
  page = await a.apply(page, 'Send message', { message: secret })
  assert.match(JSON.stringify(page), /Sensitive reply sent/)
  assert.doesNotMatch(JSON.stringify([page, list]), /private-green/)
  assert.deepEqual(a.sent('openclaw.chat')[1], { sessionId, message: secret })
  page = await a.apply(page, 'Continue setup', { value0: 'true', value1: 'true' })
  assert.deepEqual(a.sent('openclaw.chat')[2], {
    sessionId,
    wizardAnswer: { stepId: 'colors', value: [{ id: 1 }, false] },
  })
  const reset = await a.apply(page, 'Reset session')
  assert.doesNotMatch(JSON.stringify(reset), /Confirmed|private-green/)
  await a.apply(await a.open('custodian'), 'Resume session')
  assert.deepEqual(a.sent('openclaw.chat').at(-1), { sessionId })
  for (let i = 0; i < 9; i++) await a.apply(await a.open('custodian'), 'New session')
  assert.equal(list.length, 8)
  assert.equal(
    list.some((d) => d.id === sessionId),
    false,
  )
  const history = await a.visit(await a.open('custodian'), 'Saved history')
  assert.doesNotMatch(JSON.stringify(history), /private-green/)
  await a.visit(await a.visit(await a.open('custodian'), 'Gateway changes'), 'Earlier changes')
  assert.deepEqual(a.sent('openclaw.changes.list').at(-1), { limit: 30, beforeCursor: 'one' })
})
test('Caretaker respects locked choices and only the decisions offered by the request', async () => {
  const a = workbench({
    'openclaw.chat': () => ({
      question: {
        id: 'paper',
        question: 'Paper size?',
        allowFreeText: false,
        skipAction: 'exit',
        options: [{ label: 'A4', reply: 'use-a4' }],
      },
    }),
    'openclaw.approval.list': () => ({
      approvals: [{ id: 'a', request: { summary: 'Create a printer', allowedDecisions: ['deny'] } }],
    }),
    'approval.resolve': () => ({ ok: true }),
  })
  const pane = await a.apply(await a.open('custodian'), 'New session')
  assert.doesNotMatch(JSON.stringify(pane), /Send message|Allow once|Skip question|use-a4/)
  await a.apply(await a.apply(pane, 'Choose A4'), 'Deny')
  assert.equal(a.sent('openclaw.chat').at(-1)?.message, 'use-a4')
  assert.deepEqual(a.sent('approval.resolve'), [{ id: 'a', kind: 'system-agent', decision: 'deny' }])
  a.state.admin = false
  assert.equal(a.actions(await a.open('custodian')).length, 0)
})
test('Meetings preserve transcript filters, speech cursors and explicit export formats', async () => {
  let received = ''
  const a = workbench(
    {
      'transcripts.list': () => ({ sessions: [{ selector: 'paper', title: 'Print day' }] }),
      'transcripts.get': () => ({ utterances: [{ text: 'A4' }], nextCursor: 'more' }),
      'transcripts.export': () => ({ filename: '../../paper.sh', data: 'SGVsbG8=' }),
      'transcripts.summarize': () => ({ summary: { decisions: ['Use thinner stock'] } }),
    },
    {
      save: async (name, file, valid) => {
        assert.ok(valid())
        received = name + ':' + file.toString()
        return true
      },
    },
  )
  assert.throws(() => meetingFilters({ startedAfter: '2026-02-29' }))
  const meetings = await a.visit(await a.open('meetings'), 'Search meetings', {
    query: 'A4',
    startedAfter: '2026-01-01',
    agentId: 'main',
  })
  assert.deepEqual(a.sent('transcripts.list').at(-1), {
    limit: 40,
    query: 'A4',
    startedAfter: '2026-01-01T00:00:00.000Z',
    agentId: 'main',
  })
  const reader = await a.visit(meetings, 'Read transcript')
  const speech = await a.visit(await a.visit(reader, 'Find speech', { query: 'paper' }), 'Next lines')
  assert.deepEqual(a.sent('transcripts.get').at(-1), {
    selector: 'paper',
    limit: 100,
    includeUtterances: true,
    query: 'paper',
    cursor: 'more',
  })
  const saved = await a.apply(speech, 'Export transcript', { format: 'jsonl' })
  assert.equal(received, 'paper.jsonl:Hello')
  assert.match(JSON.stringify(await a.apply(saved, 'Summarize meeting')), /thinner stock/)
  assert.throws(() => decoded('SGVsbG8=!!!!!'))
  assert.equal(suggestedName('../..//bad.command'), 'bad.bin')
})
test('Logbook snapshots, standups and questions stay scoped to the selected day and capture checks the current node', async () => {
  const status = { capturePaused: true, nodeId: 'desk', captureEnabled: true }
  let snapshot = ''
  const a = workbench(
    {
      'logbook.status': () => status,
      'logbook.days': () => ({ days: ['2026-12-01', { day: '2026-12-02', cards: 1 }] }),
      'logbook.timeline': () => ({
        cards: [{ title: 'Editing', keyframeId: 3, distractions: ['Inbox', { app: 'Chat' }] }],
      }),
      'logbook.frame': () => ({ base64: 'YQ==' }),
      'logbook.standup': () => ({ text: 'In review' }),
      'logbook.ask': () => ({ answer: 'In the studio' }),
      'logbook.capture.set': () => ({ capturePaused: false }),
    },
    {
      picture: async (_, data) => {
        snapshot = data.toString()
      },
    },
  )
  const view = await a.open('logbook')
  status.nodeId = 'other'
  await assert.rejects(a.apply(view, 'Resume screen capture'), /changed/)
  assert.equal(a.sent('logbook.capture.set').length, 0)
  let day = await a.visit(view, 'Read day', {}, 1)
  assert.match(JSON.stringify(day), /Inbox, Chat/)
  // Asking for a missing standup makes the gateway write one with its model.
  assert.deepEqual(a.sent('logbook.standup'), [])
  const standup = await a.apply(day, 'Read standup')
  assert.match(JSON.stringify(standup), /In review/)
  assert.deepEqual(a.sent('logbook.standup'), [{ day: '2026-12-02', refresh: false }])
  day = (await a.service.run({ profile: 'main', action: 'back', page: standup.id })).panel!
  const updated = await a.apply(day, 'View screenshot')
  assert.equal(snapshot, 'a')
  assert.deepEqual(a.sent('logbook.frame'), [{ frameId: 3 }])
  await a.apply(updated, 'Ask Logbook', { question: 'Where?' })
  assert.deepEqual(a.sent('logbook.ask'), [{ day: '2026-12-02', question: 'Where?' }])
})
