import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ReplyGate } from '../electron/replyGate'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'
import { chunks } from '../src/shared/chat-steps'
import { lastShownMessage, unreadMessages } from '../src/shared/chatPreview'
import { publicRows } from '../src/shared/continuity'
import type { DesktopEvent, Thread } from '../src/shared/types'

type ChatEvent = Extract<DesktopEvent, { kind: 'chat' }>
const answer = 'Herald, the fictional seed order is confirmed.'
const event = (type: string, payload: Record<string, unknown> = {}, run = 'fictional-run'): ChatEvent =>
  ({ kind: 'chat', profile: 'jasper', sid: 'jasper-main', type, payload, run })
const complete = (submission = 'bot:0f1e2d3c') => event('message.complete', {
  text: answer, content: answer, status: 'complete',
  persisted_turn: { user_row_id: 1, final_assistant_row_id: 2, submission_id: submission },
})
const stored = (withheld: boolean) => [
  { row_id: 1, role: 'user', content: 'fictional request' },
  { row_id: 2, role: 'assistant', content: withheld ? '[SILENT]' : answer,
    ...(withheld && { display_metadata: { bot_reply_withheld: true, silence_admission_id: 'fictional-run' } }) },
]
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

function gate(...reads: (Record<string, unknown>[] | Error)[]) {
  const out: ChatEvent[] = []
  let count = 0
  const replies = new ReplyGate(e => out.push(e), async () => {
    const next = reads[Math.min(count++, reads.length - 1)]
    if (next instanceof Error) throw next
    return next
  }, [0, 0, 0])
  const thread = () => out.reduce<Thread>((t, e) => eventIn(t, e), { ...emptyThread('jasper'), sid: 'jasper-main' })
  return { replies, out, thread, reads: () => count }
}
const words = (t: Thread) => t.rows.map(m => m.text).filter(Boolean)

test('a withheld answer that arrives only in the completion never reaches the window', async () => {
  const g = gate(stored(true))
  g.replies.pass(event('message.start', { turn_id: 'fictional-turn' }))
  g.replies.pass(complete())
  assert.deepEqual(g.out.map(e => e.type), ['message.start'])
  await settle()
  assert.ok(!JSON.stringify(g.out).includes(answer))
  assert.deepEqual(words(g.thread()), [])
  assert.equal(g.thread().running, false)
})

test('streamed text of a turn announced as delivered waits for the stored row too', async () => {
  for (const withheld of [true, false]) {
    const g = gate(stored(withheld))
    g.replies.pass(event('session.info', { running: true, pending: [{ admission_id: 'fictional-run', input_id: 'bot:0f1e2d3c' }] }))
    g.replies.pass(event('message.start'))
    g.replies.pass(event('message.delta', { text: answer }))
    assert.ok(!JSON.stringify(g.out).includes(answer))
    g.replies.pass(complete())
    await settle()
    assert.equal(JSON.stringify(g.out).includes(answer), !withheld)
    assert.deepEqual(words(g.thread()), withheld ? [] : [answer])
  }
})

test('a delivered message meant for the person appears as usual after one read, in order', async () => {
  const g = gate(stored(false))
  g.replies.pass(complete('bot:fictional-cron'))
  g.replies.pass(event('session.info', { running: false }))
  await settle()
  assert.deepEqual(g.out.map(e => e.type), ['message.complete', 'session.info'])
  assert.deepEqual(words(g.thread()), [answer])
  assert.equal(g.reads(), 1)
})

test('turns without the prefix pass at once, without a read', () => {
  const g = gate(new Error('never read'))
  g.replies.pass(event('session.info', { pending: [{ admission_id: 'fictional-run', input_id: 'hq-q1-fictional', automation: true }] }))
  g.replies.pass(event('message.delta', { text: answer }))
  g.replies.pass(complete('hq-q1-fictional'))
  assert.equal(g.out.length, 3)
  assert.equal(g.reads(), 0)
})

test('a failed or early read is retried, a bounded number of times', async () => {
  const retried = gate(new Error('offline'), stored(false).slice(0, 1), stored(true))
  retried.replies.pass(complete())
  await settle()
  assert.equal(retried.reads(), 3)
  assert.deepEqual(words(retried.thread()), [])

  const failed = gate(new Error('offline'), new Error('offline'), new Error('offline'), stored(false))
  failed.replies.pass(complete())
  await settle()
  assert.equal(failed.reads(), 3)
  assert.ok(!JSON.stringify(failed.out).includes(answer))
  assert.deepEqual(words(failed.thread()), ['Couldn’t check this reply.'])
  assert.equal(unreadMessages(failed.thread().rows).length, 0)
  await failed.replies.retry('jasper', 'jasper-main', 'fictional-run')
  assert.deepEqual(words(failed.thread()), [answer])
  assert.equal(failed.thread().rows.some(m => m.replyCheck), false)
})

test('Try again on a withheld answer removes the placeholder', async () => {
  const g = gate(new Error('offline'), new Error('offline'), new Error('offline'), stored(true))
  g.replies.pass(complete())
  await settle()
  await g.replies.retry('jasper', 'jasper-main', 'fictional-run')
  assert.deepEqual(words(g.thread()), [])
})

test('a read that never answers cannot hold the rest of the chat', async () => {
  const out: ChatEvent[] = []
  let reads = 0
  const replies = new ReplyGate(e => out.push(e), () => { reads++; return new Promise(() => {}) }, [0, 0, 0], 5)
  replies.pass(complete())
  replies.pass(event('message.start', {}, 'next-run'))
  await settle()
  assert.equal(reads, 1)
  assert.deepEqual(out.map(e => e.type), ['message.complete', 'message.start'])
  assert.equal(out[0].payload.reply_check, 'failed')
  assert.ok(!JSON.stringify(out).includes(answer))
})

test('a tool step of the turn does not prove that its answer was for the person', async () => {
  const step = { row_id: 2, role: 'assistant', content: '', text: '', tool_calls: [{ id: 'a' }],
    display_metadata: { silence_admission_id: 'fictional-run' } }
  const g = gate([step])
  g.replies.pass(event('message.complete', { text: answer, content: answer, status: 'complete',
    persisted_turn: { user_row_id: 1, submission_id: 'bot:0f1e2d3c' } }))
  await settle()
  assert.equal(g.reads(), 3)
  assert.ok(!JSON.stringify(g.out).includes(answer))
})

test('a replaced connection drops what was waiting', async () => {
  const g = gate(stored(false))
  g.replies.pass(complete())
  g.replies.reset('jasper')
  await settle()
  assert.deepEqual(g.out, [])
})

// Stored history of a held turn. The server empties the words written beside
// tool calls; any that still carry text belong to the exchange, not the person.
const held = { silence_admission_id: 'fictional-run' }
const turn = [
  { role: 'user', content: 'When do the fictional seeds arrive?' },
  { role: 'assistant', content: 'Checking for you.', tool_calls: [{ id: 'a', function: { name: 'read_file', arguments: '{}' } }] },
  { role: 'tool', content: 'ledger', tool_call_id: 'a', name: 'read_file' },
  { role: 'assistant', content: 'The seeds arrive on Friday.' },
  { role: 'user', display_kind: 'internal_notification', platform_message_id: 'bot:0f1e',
    content: 'Message from 🤖 Herald (@herald): please confirm' },
  { role: 'assistant', content: 'Checking the ledger first.', display_metadata: held,
    tool_calls: [{ id: 'b', function: { name: 'read_file', arguments: '{}' } }] },
  { role: 'tool', content: 'ledger', tool_call_id: 'b', name: 'read_file' },
  { role: 'user', content: 'And the watering cans?' },
  { role: 'assistant', content: 'The ledger is open now.', display_metadata: held,
    tool_calls: [{ id: 'c', function: { name: 'read_file', arguments: '{}' } }] },
  { role: 'tool', content: 'ledger', tool_call_id: 'c', name: 'read_file' },
  { role: 'assistant', content: '[SILENT]', display_metadata: { ...held, bot_reply_withheld: true } },
].map((row, i) => ({ ...row, text: row.content, row_id: i + 1, timestamp: 1798000000 + i }))

test('words written beside a withheld answer fold with its exchange and set no preview', () => {
  const rows = toMessages(turn)
  const groups = chunks(rows, true).groups
  const loose = groups.flatMap(g => g.message ? [g.message.text] : [])
  assert.deepEqual(loose, ['When do the fictional seeds arrive?', 'The seeds arrive on Friday.', 'And the watering cans?'])
  const inside = groups.flatMap(g => g.activity ?? []).flatMap(g => g.message ? [g.message.text] : [])
  assert.ok(inside.includes('The ledger is open now.'))
  assert.equal(lastShownMessage(rows, true)?.text, 'And the watering cans?')
  assert.ok(!JSON.stringify(publicRows(rows)).includes('ledger'))
  // A page that starts mid-turn still knows them.
  const tail = chunks(toMessages(turn.slice(8)), true).groups
  assert.deepEqual(tail.flatMap(g => g.message ? [g.message.text] : []), [])
})

test('a report to the person after a Bot result stays', () => {
  const rows = toMessages([
    { row_id: 1, role: 'user', display_kind: 'process_complete', content: '[IMPORTANT: Background process proc_sample finished (exit code 0).\nCommand: python /tmp/dm_delivery.py --run-delivery --target herald\nOutput:\n{"status":"settled","reply":"Twelve packets."}\n]' },
    { row_id: 2, role: 'assistant', content: 'Your fictional seeds arrive on Friday.' },
  ])
  assert.ok(chunks(rows, true).groups.some(g => g.message?.text === 'Your fictional seeds arrive on Friday.'))
})
