import assert from 'node:assert/strict'
import test from 'node:test'
import { findFavorite, toggleFavorite, type FavoriteTarget } from '../src/shared/favoriteToggle'
import { isRoomKey, roomBot } from '../src/shared/identity'
import { createAction, readQuickBoard, sizeOf, stepIssue, type QuickBoard } from '../src/shared/quickActions'

const scope = { gateway: 'https://hq.example.com|me' }
const board = (tiles: QuickBoard['tiles'] = []): QuickBoard => ({
  pages: [
    { id: 'main', name: 'Home' },
    { id: 'work', name: 'Work' },
  ],
  tiles,
})
const targets: [FavoriteTarget, Record<string, unknown>][] = [
  [
    { kind: 'bot', bot: 'otto', name: 'Otto' },
    { kind: 'bot-card', name: 'Otto', bot: 'otto', botName: 'Otto', wide: true },
  ],
  [
    { kind: 'group', room: 'room:book-club', key: 'gw:default/book-club', name: 'Book club' },
    {
      kind: 'group-chat',
      name: 'Book club',
      roomKey: 'gw:default/book-club',
      roomName: 'Book club',
      wide: false,
    },
  ],
  [
    { kind: 'chat', bot: 'ivy', botName: 'Ivy', session: 's-1', title: 'Garden plan' },
    {
      kind: 'chat-session',
      name: 'Garden plan',
      bot: 'ivy',
      botName: 'Ivy',
      sessionId: 's-1',
      sessionTitle: 'Garden plan',
      wide: false,
    },
  ],
  [
    { kind: 'job', bot: 'wren', job: 'daily|digest', name: 'Digest' },
    {
      kind: 'job-card',
      name: 'Digest',
      bot: undefined,
      job: 'wren|daily|digest',
      jobName: 'Digest',
      wide: true,
    },
  ],
  [
    { kind: 'goal', goal: 'g-1', name: 'Read more' },
    { kind: 'goal', name: 'Read more', goalId: 'g-1', goalName: 'Read more', wide: true },
  ],
  [
    { kind: 'tile', pin: 'p-1', name: 'Weather' },
    { kind: 'dashboard-tile', name: 'Weather', pin: 'p-1', pinName: 'Weather', wide: false },
  ],
  [
    { kind: 'tasks', view: 'list:home', name: 'Home' },
    { kind: 'tasks', name: 'Home', taskView: 'list:home', taskViewName: 'Home', wide: true },
  ],
]

test('each kind of item becomes the card the iPhone makes, survives a read, and goes again', () => {
  for (const [target, fields] of targets) {
    const added = toggleFavorite(board(), target, scope, 'work')
    assert.equal(added.added, true)
    const card = added.board.tiles[0]
    for (const [key, value] of Object.entries(fields))
      assert.deepEqual(card[key as keyof typeof card], value, target.kind + ' ' + key)
    assert.equal(card.pageId, 'work')
    assert.equal(card.gatewayId, scope.gateway)
    assert.equal(sizeOf(card), fields.wide ? 'wide' : 'small')
    assert.equal(stepIssue(card, ['otto', 'ivy', 'wren']), undefined)
    const read = readQuickBoard(JSON.parse(JSON.stringify(added.board)))
    assert.equal(findFavorite(read, target, scope)?.id, card.id)
    assert.deepEqual(toggleFavorite(read, target, scope), { added: false, board: { ...read, tiles: [] } })
  }
})

test('a chat button and a run button count as the bot and the job', () => {
  const open = { ...createAction('open-chat', 'main', 'otto', 'a') }
  const run = { ...createAction('run-job', 'main', 'wren', 'b'), job: 'wren|daily' }
  const rows = board([open, run])
  assert.equal(findFavorite(rows, { kind: 'bot', bot: 'otto', name: 'Otto' }, scope), open)
  assert.equal(findFavorite(rows, { kind: 'job', bot: 'wren', job: 'daily', name: 'Digest' }, scope), run)
  assert.equal(
    findFavorite(rows, { kind: 'job', bot: 'otto', job: 'daily', name: 'Digest' }, scope),
    undefined,
  )
  const send = board([{ ...createAction('send', 'main', 'otto', 'c') }])
  assert.equal(findFavorite(send, { kind: 'bot', bot: 'otto', name: 'Otto' }, scope), undefined)
})

test('a card of another gateway is left alone, and an older or paired one is this gateway’s own', () => {
  const target: FavoriteTarget = { kind: 'bot', bot: 'otto', name: 'Otto' }
  const card = createAction('bot-card', 'main', 'otto', 'a')
  const other = board([{ ...card, gatewayId: 'https://other.example.com|me' }])
  assert.equal(findFavorite(other, target, scope), undefined)
  assert.equal(toggleFavorite(other, target, scope).board.tiles.length, 2)
  assert.ok(findFavorite(board([card]), target, scope))
  assert.ok(
    findFavorite(board([{ ...card, gatewayId: 'phone|me' }]), target, { ...scope, native: 'phone|me' }),
  )
})

test('a page that is gone falls back to Home, and other cards keep unknown fields', () => {
  const future = { ...createAction('bot-card', 'work', 'juno', 'z'), glow: true }
  const { board: next } = toggleFavorite(
    board([future]),
    { kind: 'group', room: 'book-club', name: 'Book club' },
    {},
    'deleted',
  )
  assert.equal(next.tiles[0], future)
  assert.equal(next.tiles[1].pageId, 'main')
  assert.equal('gatewayId' in next.tiles[1], false)
  // Cards made here before used the group’s id, with or without its prefix.
  assert.ok(findFavorite(next, { kind: 'group', room: 'room:book-club', name: 'Book club' }, {}))
})

test('a group is known by the key the iPhone gives it', () => {
  const room = { name: 'Book club', revision: 1, members: [{ profile: 'otto', member_id: 'otto' }] }
  const hosted = roomBot({ ...room, room_id: 'book-club', authority_gateway_id: 'studio' } as never)
  const app = roomBot({
    ...room,
    room_id: 'hq-app-1',
    authority_gateway_id: 'this-app',
    appKey: 'name:Book club',
  } as never)
  assert.equal(hosted.roomKey, 'gw:default/book-club')
  assert.equal(app.roomKey, 'name:Book club')
  const phone = board([{ ...createAction('group-chat', 'main', ''), roomKey: 'name:Book club' }])
  assert.ok(findFavorite(phone, { kind: 'group', room: app.id, key: app.roomKey, name: app.name }, scope))
  assert.equal(
    findFavorite(phone, { kind: 'group', room: hosted.id, key: hosted.roomKey, name: hosted.name }, scope),
    undefined,
  )
  for (const key of ['book-club', 'room:book-club', 'gw:default/book-club']) assert.ok(isRoomKey(hosted, key))
  assert.equal(isRoomKey(hosted, 'gw:ivy/book-club'), false)
})

test('an untitled goal is named, a tile keeps its size, and a Today card without a view counts as Today', () => {
  const goal = toggleFavorite(board(), { kind: 'goal', goal: 'g', name: '' }, scope).board.tiles[0]
  assert.deepEqual([goal.name, goal.goalName], ['Untitled Goal', 'Untitled Goal'])
  assert.equal(
    sizeOf(
      toggleFavorite(board(), { kind: 'tile', pin: 'p', name: 'Chart', size: 'large' }, scope).board.tiles[0],
    ),
    'large',
  )
  const today = board([{ ...createAction('tasks', 'main', '', 't'), taskView: undefined }])
  assert.ok(findFavorite(today, { kind: 'tasks', view: 'today', name: 'Today' }, scope))
  assert.equal(findFavorite(today, { kind: 'tasks', view: 'list:home', name: 'Home' }, scope), undefined)
})
