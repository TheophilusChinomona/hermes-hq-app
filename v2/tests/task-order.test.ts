import assert from 'node:assert/strict'
import test from 'node:test'
import { taskChange } from '../electron/taskChanges'
import { taskPosition } from '../src/shared/taskViews'
import { taskMove } from '../src/components/TaskOrder'
import type { HQTask } from '../src/shared/tasks'

function tasks(positions: (number | undefined)[]): HQTask[] {
  return positions.map((position, index) => ({
    id: 't' + index,
    title: 'Task ' + index,
    status: 'open',
    rev: index + 1,
    position,
  }))
}

test('moving within a filtered group updates just the moved revision and accepts fractional ranks', () => {
  const all = tasks([1, 2, 4, 5, 6])
  const visible = all.filter((_, i) => i !== 1)
  const items = taskMove(visible, 0, 1)
  assert.deepEqual(items, [{ id: 't0', rev: 1, fields: { position: 4.5 } }])
  const change = { kind: 'batch' as const, items }
  assert.deepEqual(
    taskChange(change, () => false),
    change,
  )
  assert.deepEqual(all, tasks([1, 2, 4, 5, 6]))
  assert.deepEqual(taskMove(visible, 2, 2), [])
  assert.deepEqual(taskMove(visible, 0, -1), [])
  assert.deepEqual(taskMove(visible, 3, 4), [])
})

test('manual order handles missing, tied and adjacent positions without saving the zero sentinel', () => {
  assert.equal(taskPosition({ ...tasks([0])[0], created_at: '2026-01-01T00:00:00Z' }), 1767225600)
  for (const rows of [tasks([undefined, 0, 0, 0, 0]), tasks([1, 1 + Number.EPSILON, 3, 3, 4])]) {
    for (let from = 0; from < rows.length; from++) {
      for (let to = 0; to < rows.length; to++) {
        const expected = rows.map((row) => row.id)
        expected.splice(to, 0, ...expected.splice(from, 1))
        const changes = taskMove(rows, from, to)
        const updated = rows.map((row) => {
          const change = changes.find((item) => item.id === row.id)
          if (!change) return row
          assert.equal(change.rev, row.rev)
          assert.notEqual(change.fields.position, 0)
          assert.ok(Number.isFinite(change.fields.position))
          return { ...row, ...change.fields }
        })
        updated.sort((a, b) => taskPosition(a) - taskPosition(b))
        assert.deepEqual(
          updated.map((row) => row.id),
          expected,
        )
      }
    }
  }
})

test('long groups support distant moves without exceeding the HQ transaction limit', () => {
  const rows = tasks(Array.from({ length: 700 }, (_, index) => index + 1))
  assert.equal(taskMove(rows, 0, 653).length, 1)
  const tied = tasks(Array(700).fill(1))
  assert.equal(taskMove(tied, 0, 698).length, 2)
  assert.throws(() => taskMove(tied, 0, 350), /Too many tasks/)
})
