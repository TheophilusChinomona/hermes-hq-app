import test from 'node:test'
import assert from 'node:assert/strict'
import { homeConversations } from '../src/shared/homeChats'
import { projectFinder } from '../src/shared/sessionProjects'
import { projectMatches } from '../src/shared/projectMatches'
import { actionPayload } from '../electron/sessionHistory'
import type { CanonicalSessionListRow } from '../vendor/hermes/gateway-contract.generated'

const row = (id: string, more: Partial<CanonicalSessionListRow> = {}) =>
  ({
    id,
    session_id: id,
    title: id,
    source: 'gui',
    started_at: 1,
    message_count: 1,
    running: false,
    ...more,
  }) as CanonicalSessionListRow
const find = projectFinder([
  {
    key: '/Users/me/site',
    name: 'Site',
    holders: [
      {
        profile: 'otto',
        item: { id: 's', name: 'Site', slug: 's', created_at: 1, primary_path: '/Users/me/site' },
      },
    ],
  },
])

test('Home gathers chats in no project, with the archived ones as Done', () => {
  const listed = [
    row('loose'),
    row('elsewhere', { cwd: '/Users/me/other' }),
    row('site', { cwd: '/Users/me/site/docs' }),
    row('telegram', { source: 'telegram' }),
    row('run', { source: 'cron' }),
    row('gone'),
    row('loose', { running: true }),
  ]
  const rows = homeConversations(
    listed,
    [row('old'), row('loose'), row('old-site', { cwd: '/Users/me/site' })],
    { gone: { archived: true } },
    (item) => find('otto', item),
  )
  assert.deepEqual(
    rows.map(({ id, archived, is_active }) => [id, !!archived, !!is_active]),
    [
      ['loose', false, true],
      ['elsewhere', false, false],
      ['old', true, false],
    ],
  )
})
test('a search in Home leaves out the projects’ chats and asks no gateway about them', async () => {
  const matches = await projectMatches(
    'otto',
    [
      { row: row('loose notes'), archived: false },
      { row: row('site notes', { cwd: '/Users/me/site' }), archived: false },
    ],
    {
      text: 'notes',
      key: 'home',
      roots: ['/Users/me/site'],
      own: new Set(),
      ids: new Set(['x']),
      known: () => false,
      owners: async () => {
        throw Error('asked')
      },
      home: (profile, item) => find(profile, item) === 'home',
    },
  )
  assert.deepEqual([...matches.keys()], ['loose notes'])
})
test('an archived chat changes only when that is what was asked for', () => {
  const snapshot = (archived: boolean) =>
    ({
      session_id: 'side',
      revision: 2,
      execution_generation: 1,
      message_count: 1,
      messages: [],
      info: { archived, title: 'Side' },
    }) as never
  const ask = (action: string, archived?: boolean) =>
    ({ profile: 'otto', sid: 'side', action, archived, revision: 2, generation: 1 }) as never
  for (const action of ['pin', 'unread', 'delete']) {
    assert.throws(() => actionPayload(ask(action), snapshot(true)), /Restore this chat/)
    assert.ok(actionPayload(ask(action, true), snapshot(true)))
  }
  assert.equal(actionPayload(ask('prepareDelete', true), snapshot(true)), undefined)
  assert.throws(() => actionPayload(ask('archive', true), snapshot(true)), /Restore this chat/)
  assert.throws(() => actionPayload(ask('pin', 'yes' as never), snapshot(true)), /Restore this chat/)
})
