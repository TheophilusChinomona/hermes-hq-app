import assert from 'node:assert/strict'
import test from 'node:test'
import { chunks, waitClock, waitingText, workSummary } from '../src/shared/chat-steps'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'
import type { Thread } from '../src/shared/types'

function turn(run?: string) {
  let seq = 0
  let t: Thread = emptyThread('jasper')
  return (type: string, payload = {}, now = 1000) => {
    t = eventIn(t, { kind: 'chat', profile: 'jasper', sid: 's', run, type, payload, seq: ++seq }, now)
    return t
  }
}

test('a short step stays by the dots, with the clock only after ten seconds', () => {
  const send = turn()
  send('message.start')
  const file = { name: 'read_file', tool_id: 'notes', args: { path: '/docs/notes.txt' } }
  send('tool.start', file)
  const t = send('tool.complete', { tool_id: 'notes' })
  const { groups, live } = chunks(t.rows, true, t.turn?.id)
  assert.equal(groups.length, 0)
  assert.equal(live.length, 1)
  assert.equal(waitingText('Jasper', live, 9), 'Jasper is reading notes.txt…')
  assert.equal(waitClock(9), '')
  assert.equal(waitClock(10), '0:10')
  assert.equal(waitClock(63), '1:03')
  assert.equal(waitingText('Jasper', live, 60), 'Jasper is still working…')
  assert.equal(waitingText('Jasper', [], 60), 'Jasper is still thinking…')
  const done = send('message.complete', { text: 'Done' }, 13000)
  assert.equal(done.turn, undefined)
  const result = chunks(done.rows, true)
  assert.equal(workSummary(result.groups[0].tools!), 'Worked for 12s · 1 step')
  assert.equal(result.groups[1].message?.text, 'Done')
})

test('parallel tool completions preserve the running label and any streamed reply', () => {
  const send = turn('review')
  send('message.start')
  send('tool.start', { tool_id: 'a', name: 'search_files' })
  send('tool.start', { tool_id: 'b', name: 'web_search' })
  const t = send('tool.complete', { tool_id: 'b' })
  assert.equal(waitingText('Jasper', chunks(t.rows, true, t.turn?.id).live, 60), 'Jasper is searching files…')
  const stream = send('message.delta', { text: 'Found' })
  const late = send('tool.complete', { tool_id: 'a' })
  assert.equal(late.streamId, stream.streamId)
  send('message.delta', { text: ' it.' })
  const done = send('message.complete', { text: 'Found it.' }, 43000)
  assert.equal(done.rows.length, 3)
  const { groups } = chunks(done.rows, true)
  assert.equal(workSummary(groups[0].tools!), 'Worked for 42s · 2 steps')
  assert.equal(groups[1].message?.text, 'Found it.')
  assert.equal(chunks(done.rows, false).groups.length, 1)
})

test('a queued send and interim words leave tool history on its own turn', () => {
  const send = turn('review')
  send('message.start')
  send('tool.start', { tool_id: 'a', name: 'read_file' })
  const t = send('tool.complete', { tool_id: 'a' })
  t.rows.push({ role: 'user', id: 'new', run: 'later', time: 1002, text: 'Later', delivery: 'queued' })
  send('message.interim', { text: 'One more check.' })
  const working = send('tool.start', { tool_id: 'b', name: 'web_search' })
  const active = chunks(working.rows, true, working.turn?.id)
  assert.equal(active.live.length, 2)
  assert.equal(active.groups.length, 2)
  const ended = send('session.info', { running: false })
  assert.equal(ended.turn, undefined)
  assert.equal(ended.rows.at(-1)?.stopped, true)
  const finished = chunks(ended.rows, true)
  assert.equal(finished.groups.length, 3)
  assert.equal(finished.groups[0].tools?.length, 2)
  assert.equal(finished.groups[1].message?.delivery, 'queued')
})

test('history keeps one expandable summary per reply without inferring run durations', () => {
  const rows = toMessages([
    { role: 'tool', name: 'read_file', row_id: 1 },
    { role: 'assistant', text: 'Checking.', row_id: 2 },
    { role: 'tool', name: 'write_file', row_id: 3 },
    { role: 'user', text: 'Again', row_id: 4 },
    { role: 'tool', name: 'read_file', row_id: 5 },
  ])
  const { groups, live } = chunks(rows, true, 'fresh')
  assert.equal(live.length, 0)
  assert.equal(workSummary(groups[0].tools!), '2 steps')
  assert.equal(workSummary(groups.at(-1)!.tools!), 'Read a file')
})

test('a clarify context hold stays in Tool Calls without a failed chat step', () => {
  const error = 'Context not shown yet. Always give brief context in chat before asking a question — the question card only shows the short prompt.'
  const send = turn()
  send('message.start')
  send('tool.start', { name: 'clarify', tool_id: 'held' })
  const held = send('tool.complete', { tool_id: 'held', result: { error } })
  assert.equal(held.rows[0].toolFailed, true)
  assert.deepEqual(chunks(held.rows, true, held.turn?.id).live, [])
  const history = toMessages([
    { role: 'tool', name: 'clarify', content: JSON.stringify({ error }) },
    { role: 'assistant', content: 'Oak ships today. Pine will take another week.' },
    { role: 'tool', name: 'clarify', content: JSON.stringify({ responses: [{ question: 'Which wood?', user_response: 'Oak' }] }) },
  ])
  const { groups } = chunks(history, true)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].message?.text, history[1].text)
  assert.equal(groups[1].cards?.[0].kind, 'clarify')
  for (const row of [
    { ...held.rows[0], name: 'terminal' },
    { ...held.rows[0], result: JSON.stringify({ error: 'Question delivery failed' }) },
    { ...held.rows[0], stopped: true },
  ]) assert.equal(chunks([row], true).groups[0].tools?.[0], row)
})
