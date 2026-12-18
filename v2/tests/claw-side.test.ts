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
