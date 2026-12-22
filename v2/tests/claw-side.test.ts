import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ClawSideChats } from '../electron/clawSide'
import { sideCommand, sideSelection, selectionLimit } from '../src/shared/clawSide'
import { allowsRead } from '../src/shared/readOnly'
const scope = { profile: 'maple', sid: 'agent:maple:main' }
const ask = { ...scope, action: 'ask' as const, question: 'What time?', selection: 'Let’s meet Friday.' }
test('OpenClaw side questions keep their selection through busy responses, history and retry', async () => {
  const side = new ClawSideChats()
  let failed = true
  const wire = {
    supports: () => true,
    current: () => true,
    read: true,
    write: true,
    request: async (method: string, args: Record<string, unknown>) => {
      if (method === 'sessions.companion.state') return { exchanges: [] }
      if (method === 'sessions.companion.reset') return { ok: true }
      assert.equal(method, 'sessions.companion.ask')
      assert.deepEqual(args, {
        agentId: 'maple',
        sessionKey: scope.sid,
        question: ask.question,
        selectionContext: ask.selection,
      })
      if (failed) throw Object.assign(Error('sensitive'), { code: 'SESSION_COMPANION_BUSY' })
      return { answer: 'At noon.' }
    },
  }
  const pending = side.run(ask, wire)
  assert.throws(() => side.run(ask, wire), /Wait/)
  const first = await pending
  assert.match(first.turns[0].error!, /Wait/)
  const restored = await side.run({ ...scope, action: 'history' }, wire)
  assert.deepEqual(restored.turns, first.turns)
  failed = false
  const reply = await side.run({ ...scope, action: 'retry', id: first.turns[0].id }, wire)
  assert.equal(reply.turns[0].answer, 'At noon.')
  assert.equal(reply.turns.length, 1)
  await assert.rejects(side.run({ ...scope, action: 'clear', revision: first.revision }, wire), /Refresh/)
  assert.deepEqual((await side.run({ ...scope, action: 'clear', revision: reply.revision }, wire)).turns, [])
})
test('Side Chat rejects stale, read-only and over-limit requests before mutating a chat', async () => {
  const side = new ClawSideChats()
  const wire = {
    supports: () => true,
    current: () => true,
    read: true,
    write: true,
    request: async () => ({ answer: 'From another account', exchanges: [] }),
  }
  for (const action of ['ask', 'clear', 'retry']) assert.ok(!allowsRead('clawSide', { action }))
  assert.ok(allowsRead('clawSide', { action: 'history' }))
  assert.equal(sideCommand('/btw Why?')?.[1], 'Why?')
  assert.equal(sideCommand('/side Why?')?.[1], 'Why?')
  assert.equal(sideCommand('/sideways Why?'), null)
  const excerpt = sideSelection('a'.repeat(selectionLimit - 1) + '🍀')
  assert.equal(excerpt.length, selectionLimit - 1)
  await assert.rejects(side.run({ ...ask, question: 'a'.repeat(401) }, wire), /400/)
  await assert.rejects(side.run(ask, { ...wire, write: false }), /read-only/)
  await assert.rejects(side.run(ask, { ...wire, read: false }), /offer/)
  await assert.rejects(side.run(ask, { ...wire, current: () => false }), /changed/)
  const other = await side.run({ ...scope, action: 'history' }, { ...wire, supports: () => false })
  assert.ok(!other.canAsk && !other.canClear && other.turns.length === 0)
})

test('Side Chat captures pre-send baseline, reconciles only new unambiguous exchanges, and reconciles on refresh before retry', async () => {
  const side = new ClawSideChats()
  let exchanges: { question: string; answer: string; ts?: number }[] = [
    { question: ask.question, answer: 'Older identical answer.', ts: 1700000000000 },
  ]
  let failCode: string | undefined = 'TIMEOUT'
  let stateFails = false
  let asks = 0
  let onAsk: (() => void) | undefined
  const wire = {
    supports: () => true,
    current: () => true,
    read: true,
    write: true,
    request: async (method: string) => {
      if (method === 'sessions.companion.state') {
        if (stateFails) throw Object.assign(Error('lost'), { code: 'CONNECTION_LOST' })
        return { exchanges }
      }
      asks++
      onAsk?.()
      if (failCode) throw Object.assign(Error('interrupted'), { code: failCode })
      return { answer: 'Fresh answer.', ts: 1720000000000 }
    },
  }
  // 1. Pre-existing identical question in baseline must NOT falsely confirm a timed-out ask.
  const unconfirmed = await side.run(ask, wire)
  const pendingTurn = unconfirmed.turns.find((t) => t.question === ask.question)!
  assert.match(pendingTurn.error!, /couldn’t be confirmed.*Refresh/i)
  assert.equal(pendingTurn.answer, undefined)
  // Retry before history refresh is refused without resending.
  await assert.rejects(side.run({ ...scope, action: 'retry', id: pendingTurn.id }, wire), /Refresh Side Chat/)
  assert.equal(asks, 1)

  // 2. If the answer arrives later, history refresh reconciles the turn and clears error (no retryable turn left).
  exchanges = [
    ...exchanges,
    { question: ask.question, answer: 'Late gateway answer.', ts: 1710000000000 },
  ]
  const refreshed = await side.run({ ...scope, action: 'history' }, wire)
  const settled = refreshed.turns.find((t) => t.id === pendingTurn.id)
  assert.equal(settled?.answer, 'Late gateway answer.')
  assert.equal(settled?.error, undefined)
  await assert.rejects(side.run({ ...scope, action: 'retry', id: pendingTurn.id }, wire), /Choose a failed/)
  assert.equal(asks, 1)

  // 3. Ambiguous multi-match response stays unconfirmed and refuses retry.
  onAsk = () => {
    exchanges = [
      ...exchanges,
      { question: 'Double?', answer: 'First', ts: 1710000001000 },
      { question: 'Double?', answer: 'Second', ts: 1710000002000 },
    ]
  }
  const ambig = await side.run({ ...ask, question: 'Double?' }, wire)
  const ambigTurn = ambig.turns.find((t) => t.question === 'Double?')!
  assert.match(ambigTurn.error!, /couldn’t be confirmed.*Refresh/i)
  await assert.rejects(side.run({ ...scope, action: 'retry', id: ambigTurn.id }, wire), /Refresh Side Chat/)
  assert.equal(asks, 2)

  // 4. Connection loss with unavailable baseline stays unconfirmed even if state recovers later.
  onAsk = undefined
  stateFails = true
  failCode = 'CONNECTION_LOST'
  const noBase = await side.run({ ...ask, question: 'Still there?' }, wire)
  const noBaseTurn = noBase.turns.find((t) => t.question === 'Still there?')!
  assert.match(noBaseTurn.error!, /couldn’t be confirmed.*Refresh/i)
  stateFails = false
  exchanges = [...exchanges, { question: 'Still there?', answer: 'Maybe old?', ts: 1710000003000 }]
  const afterState = await side.run({ ...scope, action: 'history' }, wire)
  assert.match(afterState.turns.find((t) => t.id === noBaseTurn.id)?.error ?? '', /couldn’t be confirmed/)
  await assert.rejects(side.run({ ...scope, action: 'retry', id: noBaseTurn.id }, wire), /Refresh Side Chat/)
  assert.equal(asks, 3)

  // 5. Genuine new exchange after timeout + history refresh=0 + late arrival before retry reconciles without resending.
  failCode = 'TIMEOUT'
  const sent = await side.run({ ...ask, question: 'Unique?' }, wire)
  const sentTurn = sent.turns.find((t) => t.question === 'Unique?')!
  assert.match(sentTurn.error!, /couldn’t be confirmed/)
  await side.run({ ...scope, action: 'history' }, wire)
  exchanges = [...exchanges, { question: 'Unique?', answer: 'Arrived right before retry.', ts: 1710000004000 }]
  const caught = await side.run({ ...scope, action: 'retry', id: sentTurn.id }, wire)
  assert.equal(caught.turns.find((t) => t.id === sentTurn.id)?.answer, 'Arrived right before retry.')
  assert.equal(caught.turns.find((t) => t.id === sentTurn.id)?.error, undefined)
  assert.equal(asks, 4)
})

test('Side Chat reserves confirmed exchanges before uncertain matching and commits retry reconciliation atomically', async () => {
  const side = new ClawSideChats()
  let exchanges: { question: string; answer: string; ts?: number }[] = []
  let nextMode: 'timeout' | 'answer' | 'error' = 'timeout'
  let answerText = 'Confirmed B'
  let nextTs = 1710000001000
  const wire = {
    supports: () => true,
    current: () => true,
    read: true,
    write: true,
    request: async (method: string) => {
      if (method === 'sessions.companion.state') return { exchanges }
      if (nextMode === 'timeout') throw Object.assign(Error('timeout'), { code: 'TIMEOUT' })
      if (nextMode === 'error') throw Error('failed')
      exchanges = [...exchanges, { question: 'Same?', answer: answerText, ts: nextTs }]
      return { answer: answerText, ts: nextTs }
    },
  }
  // Turn A times out with empty baseline.
  const afterA = await side.run({ ...ask, question: 'Same?', selection: 'selection-A' }, wire)
  const turnA = afterA.turns[0]
  assert.match(turnA.error!, /couldn’t be confirmed/)
  // Turn B succeeds with the same question text and a different selection.
  nextMode = 'answer'
  answerText = 'Answer B'
  nextTs = 1710000002000
  await side.run({ ...ask, question: 'Same?', selection: 'selection-B' }, wire)
  // History must NOT assign Turn B's exchange to Turn A.
  const refreshed = await side.run({ ...scope, action: 'history' }, wire)
  assert.match(refreshed.turns.find((t) => t.id === turnA.id)?.error ?? '', /couldn’t be confirmed/)
  assert.equal(refreshed.turns.find((t) => t.question === 'Same?' && t.selection === 'selection-B')?.answer, 'Answer B')
  // Turn A's answer arrives later; retrying unrefreshed Turn C throws and must NOT drop Turn A's metadata!
  nextMode = 'timeout'
  const afterC = await side.run({ ...ask, question: 'Third?', selection: 'selection-C' }, wire)
  const turnC = afterC.turns.find((t) => t.question === 'Third?')!
  exchanges = [...exchanges, { question: 'Same?', answer: 'Answer A', ts: 1710000001500 }]
  await assert.rejects(side.run({ ...scope, action: 'retry', id: turnC.id }, wire), /Refresh Side Chat/)
  // Because retrying C did not mutate A's uncertainty metadata, refreshing now reconciles A to 'Answer A'!
  const final = await side.run({ ...scope, action: 'history' }, wire)
  const resolvedA = final.turns.find((t) => t.id === turnA.id)
  assert.equal(resolvedA?.answer, 'Answer A')
  assert.equal(resolvedA?.error, undefined)
})

test('Side Chat preserves confirmed reservations across empty history reads and missing ask timestamps', async () => {
  const side = new ClawSideChats()
  let exchanges: { question: string; answer: string; ts?: number }[] = []
  let mode: 'timeout' | 'answer-no-ts' = 'timeout'
  const wire = {
    supports: () => true,
    current: () => true,
    read: true,
    write: true,
    request: async (method: string) => {
      if (method === 'sessions.companion.state') return { exchanges }
      if (mode === 'timeout') throw Object.assign(Error('timeout'), { code: 'TIMEOUT' })
      // Intentionally omit `ts` in the ask response while history later supplies one.
      return { answer: 'Answer B' }
    },
  }
  const afterA = await side.run({ ...ask, question: 'Same?', selection: 'sel-A' }, wire)
  const turnA = afterA.turns[0]
  assert.match(turnA.error!, /couldn’t be confirmed/)
  mode = 'answer-no-ts'
  await side.run({ ...ask, question: 'Same?', selection: 'sel-B' }, wire)
  // Intervening stale history omits B completely.
  exchanges = []
  await side.run({ ...scope, action: 'history' }, wire)
  // Later history returns B with a server-assigned timestamp. A must NOT steal B's answer.
  exchanges = [{ question: 'Same?', answer: 'Answer B', ts: 1710000009000 }]
  const afterB = await side.run({ ...scope, action: 'history' }, wire)
  assert.match(afterB.turns.find((t) => t.id === turnA.id)?.error ?? '', /couldn’t be confirmed/)
  // Once A's own distinct answer arrives alongside B, A reconciles cleanly.
  exchanges = [
    { question: 'Same?', answer: 'Answer B', ts: 1710000009000 },
    { question: 'Same?', answer: 'Answer A', ts: 1710000008000 },
  ]
  const settled = await side.run({ ...scope, action: 'history' }, wire)
  assert.equal(settled.turns.find((t) => t.id === turnA.id)?.answer, 'Answer A')
  assert.equal(settled.turns.find((t) => t.id === turnA.id)?.error, undefined)
})

test('Side Chat keeps timestamp-less confirmation reserved when empty history preceded a timed-out ask', async () => {
  const side = new ClawSideChats()
  let exchanges: { question: string; answer: string; ts?: number }[] = []
  let mode: 'answer-no-ts' | 'timeout' = 'answer-no-ts'
  const wire = {
    supports: () => true,
    current: () => true,
    read: true,
    write: true,
    request: async (method: string) => {
      if (method === 'sessions.companion.state') return { exchanges }
      if (mode === 'answer-no-ts') return { answer: 'Answer B' }
      throw Object.assign(Error('timeout'), { code: 'TIMEOUT' })
    },
  }
  // 1. Confirm B without a timestamp.
  await side.run({ ...ask, question: 'Same?', selection: 'sel-B' }, wire)
  // 2. Receive empty history omitting B.
  exchanges = []
  await side.run({ ...scope, action: 'history' }, wire)
  // 3. Ask A with identical text and different selection; A times out while baseline is empty.
  mode = 'timeout'
  const afterA = await side.run({ ...ask, question: 'Same?', selection: 'sel-A' }, wire)
  const turnA = afterA.turns.find((t) => t.selection === 'sel-A')!
  assert.match(turnA.error!, /couldn’t be confirmed/)
  // 4. B reappears with a server timestamp; A must NOT receive B's answer.
  exchanges = [{ question: 'Same?', answer: 'Answer B', ts: 1710000010000 }]
  const refreshed = await side.run({ ...scope, action: 'history' }, wire)
  const afterRefreshA = refreshed.turns.find((t) => t.id === turnA.id)!
  assert.match(afterRefreshA.error ?? '', /couldn’t be confirmed/)
  assert.equal(afterRefreshA.answer, undefined)
})
