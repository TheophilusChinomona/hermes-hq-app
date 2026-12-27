import assert from 'node:assert/strict'
import test from 'node:test'
import { reportPins, sameReport, type ReportPage } from '../src/shared/tileWindow'
import type { TileBoard } from '../src/shared/tiles'
import type { Bot } from '../src/shared/types'

test('restoring a report rechecks source, page, current owner and local approval before reading', () => {
  const bots = [{ id: 'jasper' } as Bot]
  const board: TileBoard = {
    pins: [
      {
        id: 'goal',
        value: 'goal.html',
        profile: 'jasper',
        label: 'Goal',
        kind: 'file',
        sessionId: '',
        sessionTitle: '',
        pinnedAt: 1,
      },
    ],
    pages: [
      { id: 'main', name: 'Main' },
      { id: 'other', name: 'Other' },
    ],
    at: 1,
    previewKeys: { goal: 'original' },
  }
  const approved = ['original']
  const read = () => reportPins(board, 'main', bots, approved, [])
  assert.deepEqual(read(), board.pins)
  assert.deepEqual(reportPins(board, 'main', bots, [], []), [])
  assert.deepEqual(reportPins(board, 'main', bots, approved, ['["jasper","goal.html"]']), [])
  board.pins[0].value = 'replacement.html'
  board.previewKeys.goal = 'new'
  assert.deepEqual(read(), [])
  approved.push('new')
  assert.deepEqual(read(), board.pins)
  board.pins[0].page = 'other'
  assert.deepEqual(read(), [])
  board.pins[0].page = 'main'
  board.ownerIds = []
  assert.deepEqual(read(), [])
  board.ownerIds = ['jasper']
  bots[0].hidden = true
  assert.deepEqual(read(), [])
})

test('identical presentation frames coalesce without swallowing revoked items, errors, themes or new data', () => {
  const report: ReportPage = {
    name: 'Main',
    dark: false,
    contrast: false,
    items: [
      {
        owner: 'Jasper',
        title: 'Goal',
        data: { cards: [{ kind: 'text', title: 'Week', text: 'Plan' }], seconds: 30 },
      },
      { owner: 'Atlas', title: 'Other', html: '<p>Notes</p>' },
    ],
  }
  const copy = structuredClone(report)
  assert.ok(sameReport(report, copy))
  for (const change of [
    { items: [] },
    { items: [...report.items].reverse() },
    { dark: true },
    { contrast: true },
    { tokens: { '--surface': '#fdf6e3' } },
    { name: 'Work' },
  ])
    assert.ok(!sameReport(report, { ...report, ...change }))
  copy.items[0].error = true
  assert.ok(!sameReport(report, copy))
  delete copy.items[0].error
  copy.items[1].html = '<p>Changed</p>'
  assert.ok(!sameReport(report, copy))
  copy.items[1].html = report.items[1].html
  copy.items[0].data!.cards[0].title = 'Today'
  assert.ok(!sameReport(report, copy))
})
