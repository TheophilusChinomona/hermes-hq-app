import assert from 'node:assert/strict'
import test from 'node:test'
import { recentChats } from '../src/shared/botInfoChats'
import type { SessionRow } from '../src/sessionActions'

const row = (id: string, at: number, extra: object = {}) =>
  ({ id, title: 'Chat ' + id, last_active_at: at, started_at: 1, ...extra }) as SessionRow

test('Bot Info lists the three newest ordinary chats, never the main one', () => {
  const rows = [
    row('one', 100),
    row('two', 400),
    row('three', 300),
    row('four', 200),
    row('main', 900),
    row('job', 950, { source: 'cron' }),
    row('gone', 980),
    row('late', 990),
    row('two', 400, { title: 'Chat two again' }),
  ]
  const chats = recentChats(rows, ['main', undefined], (sid) => ({
    gone: sid === 'gone',
    source: sid === 'late' ? 'cron' : undefined,
  }))
  assert.deepEqual(
    chats.map((c) => c.sid),
    ['two', 'three', 'four'],
  )
  assert.equal(chats[0].name, 'Chat two again')
  assert.equal(chats[0].time, 400_000)
  assert.deepEqual(
    recentChats([row('one', 1, { title: '' })], [], () => ({ gone: false })).map((c) => c.name),
    ['Untitled chat'],
  )
  assert.deepEqual(
    recentChats([], ['main'], () => ({ gone: false })),
    [],
  )
})
