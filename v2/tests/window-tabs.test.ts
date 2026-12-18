import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterHistory,
  localDraftTabs,
  mergeDraftTabs,
  moveWindowTab,
  readWindowTabs,
  rememberWindowTab,
  trimWindowTabs,
  visit,
  windowTabKey,
  windowTabLimit,
  type WindowHistory,
  type WindowTab,
} from '../src/shared/windowTabs'

const main = { profile: 'jasper' }
const session = { ...main, sid: 'proofs' }
const draft = { ...main, draftKey: 'jasper::draft-new', pinned: true }
const local = { ...main, gateway: '' }

test('restoration groups Bots first and ignores duplicates, foreign tabs and unsent drafts', () => {
  const saved = readWindowTabs([
    session,
    main,
    { profile: 'atlas' },
    { ...session, pinned: true },
    draft,
    { ...main, gateway: 'studio' },
    local,
    null,
    { profile: '' },
    { ...main, sid: 4 },
  ])
  assert.deepEqual(saved.map(windowTabKey), ['jasper::', 'atlas::', 'jasper::proofs'])
  assert.equal(saved[2].pinned, true)
  assert.equal(moveWindowTab(saved, windowTabKey(main), windowTabKey(session)), saved)
  const moved = moveWindowTab(saved, windowTabKey(main), 'atlas::')
  assert.deepEqual(moved.map(windowTabKey), ['atlas::', 'jasper::', 'jasper::proofs'])
  assert.deepEqual(rememberWindowTab(moved, { profile: 'tulip' }).map(windowTabKey), [
    'atlas::',
    'jasper::',
    'tulip::',
    'jasper::proofs',
  ])
})

test('draft promotion keeps position and pin when the destination is already in the strip', () => {
  const promoted = rememberWindowTab(
    [main, draft, { ...main, sid: 'next' }, session],
    session,
    windowTabKey(draft),
  )
  assert.deepEqual(promoted.map(windowTabKey), ['jasper::', 'jasper::proofs', 'jasper::next'])
  assert.equal(promoted[1].pinned, true)
  assert.equal(promoted[1].draftKey, undefined)
})

test('private drafts keep their place between shared sessions across a change in Bot count', () => {
  const first = { ...session, gateway: '' }
  const second = { ...session, gateway: 'studio' }
  const privateTabs = localDraftTabs([
    local,
    draft,
    first,
    { ...draft, draftKey: 'jasper::draft-project-p' },
    second,
  ])
  const saved = [local, { ...local, gateway: 'studio' }, first, second]
  const displayed = mergeDraftTabs(saved, privateTabs)
  assert.deepEqual(displayed, [local, saved[1], privateTabs[0], first, privateTabs[1], second])
  assert.deepEqual(
    displayed.filter((t) => !t.draftKey),
    saved,
  )
  const opened = rememberWindowTab(displayed, { ...local, sid: 'new-id' }, windowTabKey(draft))
  assert.equal(opened[2].draftPosition, undefined)
  assert.equal(opened[2].pinned, true)
})

test('history distinguishes accounts and work pages and truncates the forward branch after a new visit', () => {
  const studio = { ...local, gateway: 'studio' }
  const jobs = { ...studio, page: 'jobs' as const }
  let book: WindowHistory = { history: [], index: -1 }
  for (const destination of [local, studio, jobs, local]) book = visit(book, destination)
  assert.equal(visit(book, local), book)
  book = visit(book, studio, 1)
  assert.equal(book.index, 1)
  assert.equal(book.history[2], jobs)
  book = visit(book, { ...local, sid: 'new' })
  assert.deepEqual(book.history, [local, studio, { ...local, sid: 'new' }])
  const filtered = filterHistory(book, (t) => !t.gateway)
  assert.equal(filtered.index, 1)
  assert.deepEqual(
    filterHistory(filtered, () => false),
    { history: [], index: -1 },
  )
  for (let i = 0; i < 60; i++) book = visit(book, { ...local, sid: String(i) })
  assert.equal(book.index, 39)
  assert.equal(book.history.length, 40)
  assert.equal(book.history[0].sid, '20')
})

test('the unpinned limit reserves Mac drag space and never evicts active or working chats', () => {
  assert.deepEqual(
    [0, 280, 1589, 1590, 1800, 2010, 2220, 3100].map(windowTabLimit),
    [10, 6, 6, 7, 8, 9, 10, 10],
  )
  const tabs: WindowTab[] = [
    { profile: 'pin', pinned: true },
    main,
    { profile: 'working' },
    { profile: 'recent', used: 20 },
    { profile: 'old', used: 10 },
  ]
  const trim = (limit: number) =>
    trimWindowTabs(tabs, limit, windowTabKey(main), (t) => t.profile === 'working')
  assert.equal(trim(4), tabs)
  assert.deepEqual(
    trim(3).map((t) => t.profile),
    ['pin', 'jasper', 'working', 'recent'],
  )
  assert.deepEqual(
    trim(0).map((t) => t.profile),
    ['pin', 'jasper', 'working'],
  )
})
