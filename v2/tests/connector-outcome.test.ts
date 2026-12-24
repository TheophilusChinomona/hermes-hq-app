import assert from 'node:assert/strict'
import test from 'node:test'
import { supplementDisplay } from '../electron/displayHistory'
import { connectorOutcomeUnknown } from '../src/shared/connectorOutcome'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'
import type { Thread } from '../src/shared/types'

const lost = JSON.stringify({ error: { code: 'OUTCOME_UNKNOWN', message: 'No answer came back.' } })
const refused = JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Not allowed.' } })
const tool = 'connectors__notes__CREATE_PAGE'
const wrapped = { calls: [{ name: 'read_file', arguments: {} }, { name: tool, arguments: { title: 'Plan' } }] }

const live = (name: string, result: string, args: unknown = { title: 'Plan' }) => {
  const chat: Thread = { ...emptyThread('ivy'), sid: 'studio', running: true }
  const event = (type: string, payload: Record<string, unknown>, seq: number) =>
    ({ kind: 'chat' as const, profile: 'ivy', sid: 'studio', type, payload, seq, epoch: 'one', run: 'run' })
  let next = eventIn(chat, event('message.start', {}, 1))
  next = eventIn(next, event('tool.start', { tool_id: 'call', name, args }, 2))
  assert.equal(next.rows.find((row) => row.role === 'tool')?.outcomeUnknown, undefined)
  next = eventIn(next, event('tool.complete', { tool_id: 'call', name, args, result }, 3))
  return next.rows.find((row) => row.role === 'tool')!
}
const stored = (name: string, content: string, more: object = {}, args: unknown = { title: 'Plan' }) =>
  toMessages([{ role: 'tool', row_id: 4, name, tool_call_id: 'call', args, content, timestamp: 20, ...more } as never])[0]

test('a live connected app call that never answered says its outcome is unknown', () => {
  for (const row of [live(tool, lost), live('tool_call', lost, wrapped)])
    assert.deepEqual([row.outcomeUnknown, row.toolFailed, row.pending], [true, true, false])
})
test('a saved call keeps it, from its result or from the row itself', () => {
  assert.equal(stored(tool, lost).outcomeUnknown, true)
  assert.equal(stored('tool_call', lost, {}, wrapped).outcomeUnknown, true)
  const marked = stored(tool, 'Interrupted.', { effect_disposition: 'unknown' })
  assert.deepEqual([marked.outcomeUnknown, marked.toolFailed], [true, true])
})
test('ordinary failures, finished calls and other tools are unchanged', () => {
  assert.deepEqual([live(tool, refused).toolFailed, live(tool, refused).outcomeUnknown], [true, undefined])
  assert.deepEqual([stored(tool, refused).toolFailed, stored(tool, refused).outcomeUnknown], [true, undefined])
  assert.equal(stored(tool, '{"ok":true}', { effect_disposition: 'none' }).toolFailed, false)
  assert.equal(stored('terminal', lost, { effect_disposition: 'unknown' }).outcomeUnknown, undefined)
  assert.equal(stored('tool_call', lost, {}, { name: 'terminal' }).outcomeUnknown, undefined)
  assert.equal(connectorOutcomeUnknown({ name: 'connectors__' }, {}, lost), false)
})
test('a short display page regains the outcome from the full transcript', () => {
  const page = toMessages([{ role: 'tool', row_id: 4, name: tool, tool_call_id: 'call', timestamp: 20 } as never])
  const [row] = supplementDisplay(page, [{ role: 'tool', row_id: 4, name: tool, tool_call_id: 'call', content: lost, timestamp: 20 } as never])
  assert.deepEqual([row.outcomeUnknown, row.toolFailed], [true, true])
})
