import test from 'node:test'
import assert from 'node:assert/strict'
import { projectConversations, projectListRow, savedDone, withoutSavedDone } from '../src/shared/projectChats'
import { scopedHistory } from '../electron/scopedHistory'

const row = (id: string, more = {}) => ({
  id,
  session_id: id,
  title: id,
  source: 'tui',
  started_at: 1,
  message_count: 1,
  running: false,
  ...more,
})

test('Done lists the archived chats of its own project, however they are known to belong to it', () => {
  const rows = projectConversations(
    'otto',
    '/Book',
    ['/Book', '/Other'],
    [row('live', { cwd: '/Book' })],
    [{ id: 'tree' }],
    {},
    undefined,
    {
      rows: [
        row('folder', { cwd: '/Book/notes' }),
        row('tree-archived', { cwd: '/Other' }),
        row('member'),
        row('elsewhere', { cwd: '/Other' }),
        row('unknown'),
        row('live', { cwd: '/Book' }),
        row('cron_daily', { cwd: '/Book' }),
      ],
      member: (id) => id === 'member',
    },
  )
  assert.deepEqual(
    rows.filter((r) => r.archived).map((r) => r.id),
    ['folder', 'member'],
  )
  // Another checkout of the same project keeps its archived chats here too.
  assert.deepEqual(
    projectConversations('otto', '/Book', ['/Book', '/Other'], [], [], {}, new Set(['/Book', '/Other']), {
      rows: [row('elsewhere', { cwd: '/Other' })],
      member: () => false,
    }).map((r) => r.id),
    ['elsewhere'],
  )
  // An index read just before a restore must not put a live chat back in Done.
  assert.deepEqual(
    rows
      .filter((r) => !r.archived)
      .map((r) => r.id)
      .sort(),
    ['live', 'tree'],
  )
})

test('old Done notes are read for one chat and dropped once the archive holds them', () => {
  const id = (sid: string) => JSON.stringify(['/Book', 'otto', sid])
  const saved = { [id('one')]: true, [id('two')]: false }
  assert.equal(savedDone(saved, '/Book', 'otto', 'one'), true)
  assert.equal(savedDone(saved, '/Book', 'otto', 'two'), false)
  assert.equal(savedDone(saved, '/Book', 'wren', 'one'), false)
  assert.deepEqual(withoutSavedDone(saved, [id('one')]), { [id('two')]: false })
  assert.equal(withoutSavedDone(saved, [id('one'), id('two')]), undefined)
})

test('a project row reaches the archive action with its session id', () => {
  const listed = projectListRow({ id: 'one', title: 'Print run', message_count: 3, last_active: 9 })
  assert.deepEqual([listed.session_id, listed.message_count, listed.last_active_at], ['one', 3, 9])
})

test('archived pages carry the folder a project needs, and no folder when the gateway has none', async () => {
  const sessions = [
    {
      id: 'a',
      profile: 'otto',
      archived: true,
      title: 'A',
      cwd: '/Users/me/book',
      git_branch: 'main',
      last_active: 1,
    },
    { id: 'b', profile: 'otto', archived: true, title: 'B', last_active: 1 },
  ]
  const page = await scopedHistory(async () => ({ sessions, offset: 0, total: 2 }), {
    profile: 'otto',
    scope: 'archived',
  })
  assert.deepEqual(
    page.sessions.map((r) => [r.id, Reflect.get(r, 'cwd'), Reflect.get(r, 'git_branch')]),
    [
      ['a', '/Users/me/book', 'main'],
      ['b', undefined, undefined],
    ],
  )
})
