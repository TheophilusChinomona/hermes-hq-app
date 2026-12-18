import assert from 'node:assert/strict'
import test from 'node:test'
import { helperEvent, reconcileHelpers } from '../src/shared/helpers'

test('helper snapshots respect steering, tolerate a missed poll and accept the final report after removal', () => {
  const child = {
    subagent_id: 'one',
    goal: 'Check the floor plan',
    tool_count: 2,
    last_tool: 'read_file',
    accepting_steer: false,
  }
  let rows = reconcileHelpers([], [child], 1000)
  rows = reconcileHelpers(rows, [child], 2000)
  assert.equal(rows[0].steps.length, 1)
  assert.equal(rows[0].steer, false)
  rows = reconcileHelpers(rows, [], 3000)
  assert.equal(rows[0].status, 'running')
  rows = reconcileHelpers(rows, [], 4000)
  assert.equal(rows[0].status, 'inactive')
  rows = helperEvent(
    rows,
    'subagent.complete',
    { ...child, status: 'failed', summary: 'Missing sample list' },
    5000,
  )
  assert.equal(rows[0].summary, 'Missing sample list')
  assert.equal(reconcileHelpers(rows, [child], 6000)[0].status, 'failed')
})
