import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canShowFace,
  dragSize,
  favoriteKey,
  fromOtherGateway,
  pageBeside,
  pageNameOf,
  reorderPage,
  searchFavorites,
} from '../src/shared/favoriteBoard'
import { favoriteLayouts, layoutCards, type FavoriteLayout } from '../src/shared/favoriteLayouts'
import { createAction, readQuickBoard, sizeOf, stepIssue, type QuickBoard } from '../src/shared/quickActions'

const pages = [
  { id: 'main', name: 'Home' },
  { id: 'a', name: 'Work', glow: 1 },
  { id: 'b', name: 'Daily' },
  { id: 'c', name: 'Ops' },
]
const board = (tiles: QuickBoard['tiles'] = []): QuickBoard => ({ pages, tiles })
const order = (b: QuickBoard) => b.pages.map((p) => p.id).join('')

test('pages move to where another page is, Home stays first and unknown page fields survive', () => {
  assert.equal(order(reorderPage(board(), 'a', 'c')), 'mainbca')
  assert.equal(order(reorderPage(board(), 'c', 'a')), 'maincab')
  assert.deepEqual(reorderPage(board(), 'a', 'b').pages[2], pages[1])
  const same = board()
  for (const [id, target] of [
    ['main', 'a'],
    ['a', 'main'],
    ['a', 'a'],
    ['gone', 'a'],
    ['a', 'gone'],
  ])
    assert.equal(reorderPage(same, id, target), same)
  assert.equal(pageBeside(board(), 'a', -1), undefined)
  assert.equal(pageBeside(board(), 'a', 1), 'b')
  assert.equal(pageBeside(board(), 'c', 1), undefined)
  assert.equal(pageBeside(board(), 'main', 1), undefined)
})

test('dragging a corner picks the sizes the iPhone picks', () => {
  const box = { width: 200, height: 100 }
  const live = createAction('tasks', 'main', '')
  assert.equal(dragSize(live, box, 59, 34), live)
  assert.equal(sizeOf(dragSize(live, box, 61, 0)), 'wide')
  assert.equal(sizeOf(dragSize(live, box, 0, 36)), 'tall-card')
  const large = dragSize(live, box, 61, 36)
  assert.equal(sizeOf(large), 'large')
  assert.equal(sizeOf(dragSize(large, box, -51, 0)), 'tall-card')
  assert.equal(sizeOf(dragSize(large, box, 0, -26)), 'wide')
  const banner = { ...live, size: 'banner' as const, wide: true }
  assert.equal(dragSize(banner, box, 10, 10), banner)
  const action = createAction('new-chat', 'main', 'otto')
  const short = dragSize(action, box, 61, -31)
  assert.deepEqual([sizeOf(short), short.short], ['wide', true])
  assert.equal(dragSize(short, box, 0, 31).short, false)
  assert.equal(dragSize(createAction('section', 'main', ''), box, 100, 100).size, 'banner')
})

test('a search covers every page and folded section, and says which page a card is on', () => {
  const fold = { ...createAction('section', 'a', '', 's'), name: 'Morning notes', collapsed: true }
  const hidden = { ...createAction('send', 'a', 'otto', 'x'), name: 'Morning note' }
  const other = { ...createAction('run-job', 'b', '', 'y'), name: 'Digest', jobName: 'Paper' }
  const b = board([fold, hidden, other])
  assert.deepEqual(searchFavorites(b, ' MORNING '), [hidden])
  assert.deepEqual(
    searchFavorites(b, 'paper', (a) => a.jobName || ''),
    [other],
  )
  assert.deepEqual(searchFavorites(b, 'run-job'), [other])
  assert.deepEqual(searchFavorites(b, ' '), [])
  assert.equal(pageNameOf(b, other), 'Daily')
  assert.equal(pageNameOf(b, { ...other, pageId: 'gone' }), 'Home')
})

test('This Gateway Only hides cards of another gateway and cards whose target is missing here', () => {
  const missing = () => true
  const send = createAction('send', 'main', 'otto')
  assert.equal(
    fromOtherGateway({ ...send, gatewayId: 'two' }, 'one', undefined, () => false),
    true,
  )
  assert.equal(
    fromOtherGateway({ ...send, gatewayId: 'phone' }, 'one', 'phone', () => false),
    false,
  )
  assert.equal(fromOtherGateway(send, 'one', undefined, missing), true)
  assert.equal(fromOtherGateway(createAction('usage', 'main', ''), 'one', undefined, missing), false)
  assert.equal(
    fromOtherGateway(
      { ...createAction('proactivity', 'main', ''), bot: undefined },
      'one',
      undefined,
      missing,
    ),
    false,
  )
  assert.equal(fromOtherGateway(createAction('proactivity', 'main', 'ivy'), 'one', undefined, missing), true)
  assert.equal(canShowFace(send), true)
  assert.equal(canShowFace({ ...send, bot: undefined }), false)
  assert.equal(canShowFace(createAction('bot-card', 'main', 'otto')), false)
})

test('starter layouts match the iPhone card for card and are ready to use', () => {
  const show = (layout: FavoriteLayout, goal = true) =>
    layoutCards(layout, {
      page: 'a',
      bot: { id: 'otto', name: 'Otto' },
      goal: goal ? { id: 'g', title: 'Read more' } : undefined,
      gatewayId: 'one',
    })
  const brief = (layout: FavoriteLayout, goal = true) =>
    show(layout, goal).map((a) => a.kind + ':' + a.name + ':' + sizeOf(a))
  assert.deepEqual(brief('commandCenter'), [
    'memo:Memo:mini',
    'talk:Talk:mini',
    'quick-ask:Ask:mini',
    'add-task:Task:mini',
    'needs-you:Needs You:wide',
    'tasks:Today:wide',
    'bot-card:Otto:wide',
    'gateway-status:Gateway:small',
    'usage:Usage:small',
  ])
  assert.deepEqual(brief('dailyFocus'), [
    'tasks:Today:large',
    'goal:Read more:wide',
    'needs-you:Needs You:wide',
    'add-task:Add Task:small',
    'memo:Memo:small',
  ])
  assert.equal(brief('dailyFocus', false).length, 4)
  assert.deepEqual(brief('voiceFirst'), [
    'memo:Voice Memo:small',
    'talk:Talk:small',
    'quick-ask:Quick Ask:wide',
    'new-chat:New Chat:wide',
    'bot-card:Otto:wide',
    'add-task:Add Task:small',
    'search:Search Chats:small',
  ])
  assert.deepEqual(brief('builderOps'), [
    'gateway-status:Gateway:small',
    'usage:Usage:small',
    'active-runs:Active Now:wide',
    'job-card:Upcoming Jobs:wide',
    'kanban:Kanban:wide',
    'page:Terminal:small',
    'page:Changes:small',
  ])
  for (const layout of Object.keys(favoriteLayouts) as FavoriteLayout[]) {
    const cards = show(layout)
    assert.equal(new Set(cards.map((a) => a.id)).size, cards.length)
    const stored = JSON.parse(JSON.stringify(cards))
    for (const a of stored) {
      assert.equal(a.pageId, 'a')
      assert.equal(a.gatewayId, 'one')
      // Small and Wide are kept in `wide` alone, the way iPhone stores them.
      assert.ok(!['small', 'wide'].includes(a.size))
      assert.equal(stepIssue(a, ['default', 'otto']), undefined, a.kind)
    }
    assert.ok(readQuickBoard({ pages, tiles: stored }).tiles.every((a) => !a.unreadable))
  }
  assert.equal(layoutCards('voiceFirst', { page: 'main' }).length, 2)
})

test('page keys go by the physical key and leave the app’s own shortcuts alone', () => {
  const press = (code: string, key: string, mods: Partial<KeyboardEvent> = {}) =>
    favoriteKey({ code, key, altKey: false, metaKey: true, ctrlKey: false, shiftKey: false, ...mods }, true)
  assert.equal(press('KeyD', 'd'), 'add')
  assert.equal(press('KeyF', 'ƒ', { altKey: true }), 'search')
  assert.equal(press('Digit1', '¡', { altKey: true }), 0)
  assert.equal(press('Digit9', 'ª', { altKey: true }), 8)
  for (const [code, key, mods] of [
    ['Digit0', 'º', { altKey: true }],
    ['Digit1', '1', {}],
    ['KeyF', 'f', {}],
    ['KeyN', 'N', { shiftKey: true }],
    ['KeyD', 'd', { ctrlKey: true }],
    ['KeyD', 'd', { metaKey: false }],
  ] as const)
    assert.equal(press(code, key, mods), undefined, code)
  assert.equal(
    favoriteKey(
      { code: 'KeyD', key: 'd', altKey: false, metaKey: false, ctrlKey: true, shiftKey: false },
      false,
    ),
    'add',
  )
})
