import assert from 'node:assert/strict'
import test from 'node:test'
import { moveGateway, readRosterView } from '../src/shared/rosterView'

test('a shared view keeps only known choices', () => {
  assert.deepEqual(
    readRosterView(
      { botKind: 'bots', botActivity: 'soon', botSort: 'name', flatBots: 'yes', showHiddenBots: false,
        pinnedLook: 'rows', chatsUnder: 'x'.repeat(33), gatewayOrder: ['studio', 4, 'other'], prompt: 'private' },
      new Set(['', 'studio']),
    ),
    { botKind: 'bots', showHiddenBots: false, pinnedLook: 'rows', gatewayOrder: ['studio'] },
  )
  assert.deepEqual(readRosterView(undefined, new Set()), {})
})

test('moving a section keeps the place of the gateway whose window made the change', () => {
  // The Studio window lists every gateway but its own.
  assert.deepEqual(moveGateway(['a', 'studio', 'b', 'c'], ['a', 'b', 'c'], 2, 1), ['a', 'studio', 'c', 'b'])
  assert.deepEqual(moveGateway([], ['a', 'b'], 0, 1), ['b', 'a'])
  assert.deepEqual(moveGateway(['b'], ['b', 'a'], 1, 0), ['a', 'b'])
})
