import test from 'node:test'
import assert from 'node:assert/strict'
import {
  botGroupOrder,
  canReorder,
  chatOrderLimit,
  manualGroup,
  movedItem,
  reorderedChats,
} from '../src/shared/chatOrder'

const chat = (id: string, time: number) => ({ id, time })
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).join('')

test('choosing an order from another sort starts with what is on screen', () => {
  const keys = movedItem(['b', 'c', 'd'], 0, 2)
  assert.deepEqual(keys, ['c', 'd', 'b'])
  // An older saved order is not mixed in: nothing else on screen may move.
  assert.deepEqual(
    reorderedChats({ saved: ['x', 'c'], sortBy: 'updated', drawn: ['a', 'b', 'c', 'd', 'e', 'b'], keys }),
    ['a', 'c', 'd', 'b', 'e'],
  )
})
test('under Manual a group keeps its place in the saved order, with the chats that are not on screen', () => {
  assert.deepEqual(
    reorderedChats({
      saved: ['x', 'a', 'y', 'b', 'z'],
      sortBy: 'manual',
      drawn: [],
      keys: ['b', 'a', 'new'],
    }),
    ['x', 'b', 'a', 'new', 'y', 'z'],
  )
})
test('a very long order keeps the moved group and forgets from the end', () => {
  const saved = Array.from({ length: chatOrderLimit }, (_, i) => 'k' + i)
  const order = reorderedChats({ saved, sortBy: 'manual', drawn: [], keys: ['k4999', 'new'] })
  assert.equal(order.length, chatOrderLimit)
  assert.ok(order.includes('k4999') && order.includes('new') && !order.includes('k4998'))
})
test('a newer chat stays above the placed ones and an older one goes below', () => {
  const rows = [chat('a', 1), chat('b', 5), chat('c', 3), chat('d', 9)]
  assert.equal(ids(manualGroup(rows, (row) => row.id, ['c', 'b'])), 'dcba')
  assert.equal(ids(manualGroup(rows, (row) => row.id, [])), 'dbca')
  assert.equal(ids(rows), 'abcd')
})
test('Bot groups go newest first until someone orders them', () => {
  const groups: [string, { time: number }[]][] = [
    ['otto', [chat('a', 2)]],
    ['ivy', [chat('b', 1), chat('c', 8)]],
    ['wren', [chat('d', 4)]],
  ]
  const names = (order: string[]) => botGroupOrder(groups, order).map(([id]) => id)
  assert.deepEqual(names([]), ['ivy', 'wren', 'otto'])
  assert.deepEqual(names(['otto', 'ivy', 'wren']), ['otto', 'ivy', 'wren'])
})
test('a list ranked by tokens or cost has nothing to move', () => {
  assert.deepEqual(['updated', 'manual', undefined, 'tokens', 'cost'].map(canReorder), [
    true,
    true,
    true,
    false,
    false,
  ])
})
test('a move past the end stays inside the group', () => {
  assert.deepEqual(movedItem(['a', 'b'], 0, 9), ['b', 'a'])
  assert.deepEqual(movedItem(['a', 'b'], 5, 0), ['a', 'b'])
})
