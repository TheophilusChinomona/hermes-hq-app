import test from 'node:test'
import assert from 'node:assert/strict'
import { badgeText, placeBadges, unreadTaskChats } from '../src/shared/placeBadges'

const bots = [{ id: 'otto' }, { id: 'wren' }, { id: 'juno', hidden: true }]
const run = (extra: Partial<Parameters<typeof placeBadges>[0]>) => {
  const { tasks: _tasks, ...pins } = counts(extra)
  return pins
}
const counts = (extra: Partial<Parameters<typeof placeBadges>[0]>) =>
  placeBadges({
    bots,
    threads: {},
    attention: new Set(),
    sideUnread: new Map(),
    unread: () => false,
    muted: () => false,
    sessionsPinned: true,
    ...extra,
  })

test('Sessions counts unread side chats, and Chat keeps the Bots’ own chats', () => {
  const sideUnread = new Map([
    ['otto', new Set(['a', 'b'])],
    ['juno', new Set(['c'])],
  ])
  const unread = (id: string) => id === 'wren'
  assert.deepEqual(run({ sideUnread, unread }), {
    chat: { unread: 1, waiting: 0 },
    sessions: { unread: 2, waiting: 0 },
  })
  assert.deepEqual(run({ sideUnread, unread, sessionsPinned: false }), {
    chat: { unread: 2, waiting: 0 },
    sessions: { unread: 0, waiting: 0 },
  })
  assert.equal(run({ sideUnread, muted: (id) => id === 'otto' }).sessions.unread, 0)
  // One Bot with both kinds of unread chat is one Bot.
  assert.equal(run({ sideUnread, unread: (id) => id === 'otto', sessionsPinned: false }).chat.unread, 1)
})

test('a chat waiting for an answer is counted where it is listed, even when muted', () => {
  const threads = {
    'otto::': { profile: 'otto' },
    'otto::side': { profile: 'otto', requested: 'side' },
    'wren::draft-new': { profile: 'wren' },
    'juno::x': { profile: 'juno', requested: 'x' },
    'room:look': { profile: 'wren', groupActions: [{}] as never },
  }
  const attention = new Set(['otto::', 'otto::side', 'wren::draft-new', 'juno::x'])
  assert.deepEqual(run({ threads, attention, muted: () => true }), {
    chat: { unread: 0, waiting: 2 },
    sessions: { unread: 0, waiting: 2 },
  })
  assert.deepEqual(run({ threads, attention, sessionsPinned: false }).chat.waiting, 4)
  assert.equal(run({ threads }).chat.waiting, 1)
})

test('a chat this window never opened counts where it is listed', () => {
  const attention = new Set(['otto::', 'wren::side-9', 'juno::', 'gone::x'])
  assert.deepEqual(run({ attention }), {
    chat: { unread: 0, waiting: 1 },
    sessions: { unread: 0, waiting: 1 },
  })
  assert.equal(run({ attention, sessionsPinned: false }).chat.waiting, 2)
})

test('large counts stay readable', () => {
  assert.equal(badgeText(99), '99')
  assert.equal(badgeText(100), '99+')
})

test('an unread task chat counts on Chat, once, with or without a Sessions pin', () => {
  const taskChats = new Map([
    ['otto', [{ id: 'a' }, { id: 't' }]],
    ['juno', [{ id: 'hidden' }]],
    ['wren', [{ id: 'read' }]],
  ])
  const taskUnread = unreadTaskChats(taskChats, (_profile, sid) => sid !== 'read' && sid !== 't')
  assert.deepEqual([...taskUnread.keys()], ['otto', 'juno'])
  const sideUnread = new Map([['otto', new Set(['a', 'b'])]])
  assert.deepEqual(run({ sideUnread, taskUnread }), {
    chat: { unread: 1, waiting: 0 },
    sessions: { unread: 1, waiting: 0 },
  })
  assert.deepEqual(run({ sideUnread, taskUnread, sessionsPinned: false }).chat.unread, 2)
  assert.equal(run({ taskUnread }).chat.unread, 1)
  // Beside the Bot list only these still count.
  assert.equal(counts({ sideUnread, taskUnread, unread: () => true }).tasks, 1)
  assert.equal(run({ taskUnread, muted: () => true }).chat.unread, 0)
})
