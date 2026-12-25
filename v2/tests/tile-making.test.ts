import test from 'node:test'
import assert from 'node:assert/strict'
import {
  changeTilePrompt,
  duplicateTilePrompt,
  firstLine,
  hasChange,
  newTilePrompt,
  pagePath,
  scheduleWords,
  tileSchedules,
  tileTurn,
  toggleChange,
} from '../src/shared/tileMaking'
import type { Message } from '../src/shared/types'

test('a new tile is asked for with its size, its schedule and the hand-over line the app looks for', () => {
  const text = newTilePrompt('Open tasks', 'medium', '0 * * * *')
  assert.match(text, /^Make me a live tile for my Hermes HQ Dashboard showing: Open tasks\n/)
  assert.match(
    text,
    /especially at Medium \(2×1 wide\)\. Keep it up to date with a scheduled job running hourly \(cron: 0 \* \* \* \*\)/,
  )
  assert.match(text, /MEDIA:\/absolute\/path\/to\/the\/tile\.html/)
  assert.match(
    newTilePrompt('x'),
    /it makes\. Keep it up to date with a scheduled job on a sensible schedule/,
  )
  assert.match(scheduleWords('once'), /do not create a scheduled job/)
  assert.deepEqual([tileSchedules.length, tileSchedules[0][0], tileSchedules.at(-1)![0]], [8, 'auto', 'once'])
})
test('a change keeps the same page, and a copy never overwrites it', () => {
  const change = changeTilePrompt('/Users/me/plan.html', 'Show totals')
  assert.match(change, /^Change my Hermes HQ Dashboard tile \/Users\/me\/plan\.html: Show totals/)
  assert.ok(change.endsWith('MEDIA:/Users/me/plan.html'))
  assert.match(
    duplicateTilePrompt('/Users/me/plan.html', 'Plan', 'expenses', 'tall'),
    /do not overwrite \/Users\/me\/plan\.html\)\. Design it to look great especially at Tall/,
  )
})
test('the page comes from the MEDIA line, else the last absolute .html path', () => {
  assert.equal(pagePath('Saw /tmp/old.html\nMEDIA:/Users/me/new.html'), '/Users/me/new.html')
  assert.equal(pagePath('Wrote `/Users/me/new.html`.'), '/Users/me/new.html')
  assert.equal(pagePath('MEDIA: ~/tiles/a.html'), '~/tiles/a.html')
  for (const text of ['https://example.com/a.html', 'tiles/a.html', 'Which month?'])
    assert.equal(pagePath(text), undefined)
})
test('only this ask’s own turn hands a page over', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const row = (role: Message['role'], text: string, more: Partial<Message> = {}): Message => ({
    id: role + text,
    role,
    text,
    time: 1,
    ...more,
  })
  const ask = row('user', 'Make it\n\nTile request ' + id)
  assert.deepEqual(tileTurn([row('assistant', 'MEDIA:/early.html')], id), {
    found: false,
    path: undefined,
    problem: undefined,
    replied: false,
    stopped: false,
  })
  assert.equal(
    tileTurn(
      [ask, row('assistant', 'Done MEDIA:/a.html'), row('user', 'More'), row('assistant', 'MEDIA:/b.html')],
      id,
    ).path,
    '/a.html',
  )
  assert.equal(
    tileTurn([ask, row('assistant', 'Done', { files: [{ path: '/c.html', name: 'c.html' } as never] })], id)
      .path,
    '/c.html',
  )
  assert.equal(tileTurn([ask, row('assistant', 'MEDIA:/a.html', { pending: true })], id).path, undefined)
  assert.equal(tileTurn([ask, row('error', 'The model is busy')], id).problem, 'The model is busy')
  // After a restart the turn may still run: a path in passing isn't the page yet, a hand-over is.
  const passing = [ask, row('assistant', 'Writing /Users/me/draft.html now.')]
  assert.equal(tileTurn(passing, id).path, '/Users/me/draft.html')
  assert.equal(tileTurn(passing, id, true).path, undefined)
  assert.equal(tileTurn([...passing, row('assistant', 'MEDIA:/a.html')], id, true).path, '/a.html')
  assert.equal(firstLine('\n The model is busy\nTrace'), 'The model is busy.')
})
test('a quick change joins what is typed and comes out again', () => {
  const change = 'Make it a bar chart'
  assert.equal(toggleChange(change, ''), change)
  assert.equal(toggleChange(change, 'Add last month'), 'Add last month, make it a bar chart')
  assert.equal(toggleChange(change, 'Add last month.'), 'Add last month. Make it a bar chart')
  assert.equal(toggleChange(change, 'Add last month, make it a bar chart'), 'Add last month')
  assert.equal(toggleChange(change, 'Make it a bar chart, add last month'), 'Add last month')
  assert.equal(hasChange('MAKE IT A BAR CHART', change), true)
})
