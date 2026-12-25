import test from 'node:test'
import assert from 'node:assert/strict'
import { trimHistory } from '../src/historyBudget'
import { emptyThread } from '../src/shared/messages'
import { shelfEntries } from '../src/continuity'
import type { State } from '../src/store'

function fixture() {
  const threads: State['threads'] = {}
  for (let i = 0; i < 50; i++) {
    const sid = String(i)
    threads[sid] = { ...emptyThread('jasper', sid), sid, rows: Array.from({ length: 90 }, (_, j) => ({
      id: 'row:' + j, role: 'assistant', text: 'Page ' + i, time: i * 100 + j,
    })) }
  }
  return { key: '0', threads, bots: [], status: 'online', windowTabs: [], prefs: { unread: [], pinned: [] } } as unknown as State
}
test('fifty chats shrink cold plain history while retaining subscriptions, offline shelf and pending work', () => {
  const state = fixture()
  const t = state.threads
  t[1].draft = 'still typing'
  t[2].running = true
  t[3].rows[0].delivery = 'failed'
  t[4].links = ['https://example.org']
  t[5].unread = true
  state.windowTabs.push({ profile: 'jasper', sid: '6', pinned: true })
  t[7].held = true
  const trimmed = trimHistory(state, key => key === '8', 123)!
  assert.equal(Object.keys(trimmed).length, 50)
  for (const [key] of shelfEntries(state)) assert.equal(trimmed[key], t[key])
  for (let i = 0; i <= 8; i++) assert.equal(trimmed[i], t[i])
  assert.equal(trimmed[9].cachedAt, 123)
  assert.deepEqual(trimmed[9].rows, t[9].rows.slice(-24))
  assert.equal(trimmed[9].sid, '9')
  assert.ok(Object.values(trimmed).reduce((n, thread) => n + thread.rows.length, 0) <= 3600)
  assert.equal(trimHistory({ ...state, threads: trimmed }, () => false), undefined)
  assert.equal(trimHistory({ ...state, status: 'offline' }, () => false), undefined)
})

test('an accepted admission and its recovery copy are not reproducible cold history', () => {
  const state = fixture()
  const thread = state.threads['1']
  thread.rows[0] = { ...thread.rows[0], role: 'user', text: 'Continue', run: 'admission',
    sent: { owner: 'fictional-owner', sid: '1', generation: 0, until: 300000 } }
  const trimmed = trimHistory(state, () => false, 400000)!
  assert.equal(trimmed['1'], thread)
  assert.equal(trimmed['2'].cachedAt, 400000)
})
