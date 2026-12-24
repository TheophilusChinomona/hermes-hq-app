import assert from 'node:assert/strict'
import test from 'node:test'
import { editGoal } from '../electron/goalEdit'
import { goalOutOfTurns, goalStale, goalStaleAfter, sameGoal } from '../src/shared/goalState'
import type { GoalSnapshot } from '../vendor/hermes/gateway-contract.generated'

const now = 1_800_000_000_000
const goal: GoalSnapshot = {
  title: 'Write the guide', status: 'active', turns_used: 2, max_turns: 250, contract: {}, subgoals: [], gates: [],
  created_at: now / 1000 - 60,
}

test('a goal counts as stale only when it sat for six hours and nothing can move it', () => {
  const old = { ...goal, updated_at: (now - goalStaleAfter) / 1000 }
  assert.equal(goalStale(goal, false, now), false)
  assert.equal(goalStale(old, false, now), true)
  assert.equal(goalStale(old, true, now), false)
  assert.equal(goalStale({ ...old, wait_barrier: { type: 'until' } as never }, false, now), false)
  assert.equal(goalStale({ ...goal, created_at: null }, false, now), false)
  assert.equal(goalStale({ ...goal, status: 'done' }, false, now), true)
})

test('Continue replaces Resume only when the turns ran out', () => {
  assert.equal(goalOutOfTurns({ ...goal, status: 'paused', paused_reason: 'turn budget exhausted (250/250 turns used)' }), true)
  assert.equal(goalOutOfTurns({ ...goal, status: 'paused', paused_reason: 'waiting on you: pick a finish' }), false)
  assert.equal(goalOutOfTurns({ ...goal, paused_reason: 'turn budget exhausted' }), false)
  assert.equal(sameGoal({ ...goal, created_at: 1 }, goal), false)
})

test('an edit names the goal it changes and drops only the guard an older gateway refuses', async () => {
  const sent: Record<string, unknown>[] = []
  const client = (error?: object) => ({
    request: async (_: string, params: { args: Record<string, unknown> }) => {
      sent.push(params.args)
      if (error && 'expected_created_at' in params.args) throw Object.assign(Error(), error)
      return { control: { revision: '2' }, dispatch: { output: 'Goal updated.' } }
    },
  }) as never
  const guarded = { text: 'Write the short guide', expected_title: goal.title, expected_created_at: goal.created_at }
  assert.equal((await editGoal(client(), 'one', goal, ' Write the short guide ')).output, 'Goal updated.')
  assert.deepEqual(sent, [guarded])
  sent.length = 0
  await editGoal(client({ code: 4001, message: 'invalid_params', data: { reason: 'invalid_params' } }), 'one', goal, 'Write the short guide')
  assert.deepEqual(sent, [guarded, { text: 'Write the short guide', expected_title: goal.title }])
  for (const error of [{ code: 4001, message: 'x', data: { reason: 'invalid_params', detail: 'the goal changed' } }, { message: 'socket closed' }]) {
    sent.length = 0
    await assert.rejects(editGoal(client(error), 'one', goal, 'Write the short guide'))
    assert.equal(sent.length, 1)
  }
  await assert.rejects(editGoal(client(), 'one', null, 'Anything'), /goal/)
})
