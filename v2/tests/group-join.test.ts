import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canLeaveAll,
  cleanGroupName,
  groupMembership,
  joinRows,
  joinState,
  leavableGroups,
} from '../src/shared/groupJoin'
import { appendMention, authorHandle, everyoneRank } from '../src/shared/composerReferences'
import { fitGroupPhoto } from '../src/avatar'
import type { Bot } from '../src/shared/types'

test('a group switch is open, full at six or held at two, as on the iPhone', () => {
  assert.equal(joinState(false, 6), 'full')
  assert.equal(joinState(true, 6), 'open')
  assert.equal(joinState(true, 2), 'floor')
  assert.equal(joinState(true, 1), 'floor')
  assert.equal(joinState(false, 1), 'open')
  assert.equal(canLeaveAll([]), false)
  assert.equal(canLeaveAll([3, 4]), true)
  assert.equal(canLeaveAll([3, 2]), false)
  assert.equal(cleanGroupName('  ' + 'a'.repeat(70)), 'a'.repeat(64))
})
test('groups are listed by name with this Bot’s place in each', () => {
  const rows = [
    { id: 'otto', name: 'Otto' },
    { id: 'room:b', name: 'walks', members: ['otto', 'ivy'] },
    { id: 'room:a', name: 'Books', members: ['ivy', 'wren', 'juno'] },
  ] as Bot[]
  assert.deepEqual(
    joinRows(rows, 'otto').map((r) => [r.room.name, r.member, r.count]),
    [
      ['Books', false, 3],
      ['walks', true, 2],
    ],
  )
})
test('Mention uses the member’s handle and goes after the draft', () => {
  const room = {
    members: ['otto', 'linked:seat-2'],
    handles: { otto: 'otto-2', 'linked:seat-2': 'ivy' },
    memberIds: { otto: 'seat-1', 'linked:seat-2': 'seat-2' },
  }
  assert.equal(authorHandle(room, 'otto'), 'otto-2')
  assert.equal(authorHandle(room, JSON.stringify(['member', 'gw', 'seat-2', 'ivy'])), 'ivy')
  assert.equal(authorHandle(room, 'gone'), undefined)
  assert.equal(authorHandle(room, JSON.stringify(['member', 'gw', 'seat-9', 'ivy'])), undefined)
  assert.equal(authorHandle(undefined, 'otto'), undefined)
  assert.equal(appendMention('', 'ivy'), '@ivy ')
  assert.equal(appendMention('Ask', 'ivy'), 'Ask @ivy ')
  assert.equal(appendMention('Ask\n', 'ivy'), 'Ask\n@ivy ')
})
test('everyone is first while its name is typed and never above an exact handle', () => {
  assert.equal(everyoneRank('', ['eve']), 'first')
  assert.equal(everyoneRank('ev', ['eve']), 'first')
  assert.equal(everyoneRank('eve', ['Eve']), 'last')
  assert.equal(everyoneRank('one', []), 'last')
  assert.equal(everyoneRank('otto', []), undefined)
})
test('a group photo steps down in size and quality until it fits', () => {
  const tries: string[] = []
  const url = fitGroupPhoto(
    (side) => (quality) => {
      tries.push(side + '@' + quality)
      return 'data:image/jpeg;base64,' + 'A'.repeat(Math.round(side * side * quality))
    },
    24000,
  )
  assert.ok(url && url.length <= 24000)
  assert.equal(tries[0], '256@0.8')
  assert.equal(tries.at(-1), '256@0.3')
  assert.equal(
    fitGroupPhoto(() => () => 'data:,', 24000),
    undefined,
  )
})

const room = (id: string, members: string[], patch: Partial<Bot> = {}) =>
  ({ id: 'room:' + id, name: id, members, localRoom: true, roomRevision: 3, ...patch }) as Bot
const open = { canEdit: true, seatable: () => true }

test('a switch works unless the room is full, at its floor, or not ours to change', () => {
  assert.deepEqual(groupMembership(room('a', ['ivy', 'wren']), 'otto', open), {
    on: false,
    locked: false,
    note: '2 bots',
  })
  assert.deepEqual(groupMembership(room('a', ['ivy', 'wren', 'otto']), 'otto', open), {
    on: true,
    locked: false,
    note: '3 bots',
  })
  assert.deepEqual(groupMembership(room('a', ['ivy', 'otto']), 'otto', open), {
    on: true,
    locked: true,
    note: 'Needs at least 2 bots',
  })
  assert.deepEqual(groupMembership(room('a', ['a', 'b', 'c', 'd', 'e', 'f']), 'otto', open), {
    on: false,
    locked: true,
    note: 'Full (6 bots)',
  })
  assert.equal(groupMembership(room('a', ['a', 'b', 'c', 'd', 'e', 'otto']), 'otto', open).locked, false)
  assert.equal(
    groupMembership(room('a', ['ivy', 'linked:x'], { localRoom: false }), 'otto', open).locked,
    true,
  )
  assert.equal(
    groupMembership(room('a', ['ivy', 'linked:x'], { localRoom: false, appRoom: true }), 'otto', {
      ...open,
      canEdit: false,
    }).locked,
    false,
  )
  assert.equal(groupMembership(room('a', ['ivy', 'wren']), 'otto', { ...open, canEdit: false }).locked, true)
  assert.deepEqual(groupMembership(room('a', ['ivy', 'wren']), 'otto', { ...open, seatable: () => false }), {
    on: false,
    locked: true,
    note: 'Unavailable on this gateway',
  })
})

test('leaving every group is offered only when no group would drop below two bots', () => {
  const big = room('a', ['ivy', 'wren', 'otto']),
    small = room('b', ['ivy', 'otto']),
    other = room('c', ['ivy', 'wren'])
  assert.deepEqual(leavableGroups([big, other], 'otto'), [big])
  assert.deepEqual(leavableGroups([big, small], 'otto'), [])
  assert.deepEqual(leavableGroups([other], 'otto'), [])
})
