import assert from 'node:assert/strict'
import test from 'node:test'
import { ConnectionCards } from '../electron/connectionCards'
import { emptyThread, eventIn, updateQuestion } from '../src/shared/messages'
import { restoreQuestion } from '../src/shared/questions'
import type { Ops } from '../src/shared/types'

const future = Date.now() / 1000 + 600
const target = (name: string, state: string, more = {}) => ({ name, kind: 'connector', action: 'connect', state, ...more })
const payload = (seq: number, targets: unknown[], more = {}) => ({ op_id: 'op-1', seq, deadline_at: future, timeout_seconds: 600, targets, ...more })
const base = { profile: 'jasper', sid: 'studio', id: 'op-1' }

test('a connection card follows its operation and ignores frames that arrive late', () => {
  const cards = new ConnectionCards()
  const first = cards.open('jasper', 'studio', payload(1, [target('gmail', 'pending')]))!
  assert.equal(first.id, 'op-1')
  assert.ok(first.expiresAt! > Date.now())
  const second = cards.update('jasper', 'studio', payload(3, [target('gmail', 'initiated', { connect_url: 'https://accounts.example.com/a' })]))
  assert.equal(second?.question?.targets?.[0].state, 'initiated')
  assert.equal(cards.update('jasper', 'studio', payload(2, [target('gmail', 'failed')])), undefined)
  // A replay of the first request cannot turn the card back.
  assert.equal(cards.open('jasper', 'studio', payload(1, [target('gmail', 'pending')]))?.targets?.[0].state, 'initiated')
  assert.equal(cards.update('jasper', 'other', payload(4, [target('gmail', 'connected')], { settled: true })), undefined)
  assert.deepEqual(
    cards.update('jasper', 'studio', payload(4, [target('gmail', 'connected', { display: 'Gmail' }), target('slack', 'skipped')], { settled: true })),
    { settled: ['Gmail'] },
  )
  assert.deepEqual(cards.list('jasper', 'studio'), [])
})

test('reopening a chat restores only the operation that is still open', () => {
  const cards = new ConnectionCards()
  cards.open('jasper', 'studio', payload(1, [target('gmail', 'pending')]))
  cards.restore('jasper', 'studio', { ...payload(5, [target('github', 'pending')]), op_id: 'op-2' })
  assert.deepEqual(cards.list('jasper', 'studio').map((q) => q.id), ['op-2'])
  cards.restore('jasper', 'studio', null)
  assert.deepEqual(cards.list('jasper', 'studio'), [])
})

test('answers go to the open operation, with only the values it asked for', async () => {
  const cards = new ConnectionCards()
  const calls: unknown[] = []
  const act = (q: Partial<Ops['connectionCard'][0]>) =>
    cards.act({ ...base, ...q } as Ops['connectionCard'][0], async (method, params) => void calls.push([method, params]))
  await assert.rejects(act({ action: 'continue' }), /no longer pending/)
  cards.open('jasper', 'studio', payload(1, [
    target('github', 'pending', { kind: 'mcp', action: 'install', required_env: [{ name: 'TOKEN', required: true, secret: true, default: '' }] }),
  ]))
  await act({ action: 'approve', name: 'github', env: { TOKEN: 'demo', PATH: '/tmp' } })
  await act({ action: 'skip', name: 'github', env: { TOKEN: 'demo' } })
  await act({ action: 'retry', name: 'github' })
  await act({ action: 'continue' })
  await assert.rejects(act({ action: 'approve', name: 'slack' }), /changed/)
  const params = { op_id: 'op-1', owner: { type: 'session', session_id: 'studio' } }
  assert.deepEqual(calls, [
    ['connection.respond', { ...params, result: { targets: [{ name: 'github', status: 'approved', env: { TOKEN: 'demo' } }] } }],
    ['connection.respond', { ...params, result: { targets: [{ name: 'github', status: 'skipped' }] } }],
    ['connectors.connect', { owner: params.owner, connectors: ['github'], reconnect: true }],
    ['connection.respond', { ...params, result: { settled_by: 'continue' } }],
  ])
})

test('the chat keeps the card size through updates and notes the connected app once', () => {
  const cards = new ConnectionCards()
  const q = cards.open('jasper', 'studio', payload(1, [target('gmail', 'pending')]))!
  const next = cards.update('jasper', 'studio', payload(2, [target('gmail', 'initiated')]))!.question!
  assert.equal(restoreQuestion({ ...q, minimized: true }, next).minimized, true)
  let chat = updateQuestion({ ...emptyThread('jasper'), sid: 'studio' }, q)
  chat = updateQuestion(chat, next)
  assert.equal(chat.prompts.length, 1)
  chat = eventIn(chat, { kind: 'chat', profile: 'jasper', sid: 'studio', type: 'request.cancel', payload: { id: 'op-1', connected: ['Gmail'] } })
  assert.equal(chat.prompts.length, 0)
  assert.deepEqual(chat.rows.map((row) => row.text), ['Gmail connected'])
})
