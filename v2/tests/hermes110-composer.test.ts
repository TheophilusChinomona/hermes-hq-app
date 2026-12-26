import assert from 'node:assert/strict'
import test from 'node:test'
import { dismissPromptSuggestion } from '../vendor/hermes/prompt-suggestion'
import { emptyThread, eventIn } from '../src/shared/messages'
import { offeredSuggestion } from '../src/shared/promptSuggestion'
import { allowedSetting } from '../src/shared/sync'
import type { Message, Thread } from '../src/shared/types'

const row = (text: string): Message => ({ id: text, role: 'user', text, time: 5 })
const chat = (): Thread => ({ ...emptyThread('otto', 'one'), rows: [row('Compare the samples')] })
type Step = [type: string, payload: Record<string, unknown>]
const feed = (t: Thread, ...steps: Step[]) =>
  steps.reduce(
    (now, [type, payload]) => eventIn(now, { kind: 'chat', profile: 'otto', sid: 'one', type, payload } as never),
    t,
  )
const start = (turn_id: string): Step => ['message.start', { turn_id }]
const done: Step = ['message.complete', { text: 'Two fit.', status: 'completed' }]
const idea = (turn_id: string, text = ' Order the first one '): Step => ['prompt.suggestion', { text, turn_id }]

test('a suggestion shows only after the finished turn it names', () => {
  assert.equal(offeredSuggestion(feed(chat(), start('a'), done, idea('a'))), 'Order the first one')
  assert.equal(offeredSuggestion(feed(chat(), start('a'), idea('a'))), undefined)
  assert.equal(offeredSuggestion(feed(chat(), start('a'), done, idea('b'))), undefined)
  assert.equal(offeredSuggestion(feed(chat(), start('a'), done, idea('a'), start('b'), done)), undefined)
  // Hermes before v1.1.0 names no turn and sends no suggestion.
  assert.equal(offeredSuggestion(feed(chat(), ['message.start', {}], done, idea('a'))), undefined)
})

test('a suggestion adds nothing to the conversation', () => {
  const before = feed(chat(), start('a'), done)
  assert.deepEqual(feed(before, idea('a')).rows, before.rows)
})

test('a draft, a running reply, a question or a newer request hides the suggestion', () => {
  const ready = feed(chat(), start('a'), done, idea('a'))
  const hidden: Partial<Thread>[] = [
    { draft: 'x' },
    { files: [{} as never] },
    { links: ['https://example.com'] },
    { quoted: row('Earlier') },
    { running: true },
    { submitting: true },
    { compacting: true },
    { held: true },
    { queued: [{} as never] },
    { prompts: [{} as never] },
    { rows: [...ready.rows, row('Something newer')] },
  ]
  for (const change of hidden) assert.equal(offeredSuggestion({ ...ready, ...change }), undefined, JSON.stringify(change))
  assert.equal(offeredSuggestion(ready), 'Order the first one')
})

test('a saved reply keeps its suggestion, and any newer reply or report ends it', () => {
  const saved: Step = [
    'message.complete',
    { text: 'Two fit.', status: 'completed', persisted_turn: { user_row_id: 7, final_assistant_row_id: 8 } },
  ]
  const ready = feed(chat(), start('a'), saved, idea('a'))
  assert.equal(ready.rows.at(-1)?.id, 'row:8')
  const answer = (id: string): Message => ({ id, role: 'assistant', text: 'Two fit.', time: 6 })
  const reloaded = [{ ...row('Compare the samples'), id: 'row:7' }, answer('row:8')]
  assert.equal(offeredSuggestion({ ...ready, rows: reloaded }), 'Order the first one')
  // The same words were asked and answered again on another device.
  const again = [...reloaded, { ...row('Compare the samples'), id: 'row:9' }, answer('row:10')]
  assert.equal(offeredSuggestion({ ...ready, rows: again }), undefined)
  const report: Message = { id: 'row:9', role: 'note', text: 'Done', time: 7, update: { title: 'Daily list', kind: 'job' } }
  assert.equal(offeredSuggestion({ ...ready, rows: [...reloaded, report] }), undefined)
})

test('Escape hides one suggestion and the next turn brings a new one', () => {
  const ready = feed(chat(), start('a'), done, idea('a'))
  const dismissed = { ...ready, suggestion: dismissPromptSuggestion(ready.suggestion!) }
  assert.equal(offeredSuggestion(dismissed), undefined)
  assert.equal(offeredSuggestion(feed(dismissed, start('b'), done, idea('b', 'Next'))), 'Next')
})

test('the choice follows the person to their other devices', () => {
  assert.equal(allowedSetting('hqn.suggestNextMessage'), true)
})
