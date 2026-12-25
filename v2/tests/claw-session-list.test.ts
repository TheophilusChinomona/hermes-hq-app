import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sessionFacts, sessionZone } from '../electron/claw/sessionZone'
import {
  cameFrom,
  clawSections,
  codingPlace,
  listedSource,
  nextWake,
  waitsInSnoozed,
  type ClawFacts,
  type ClawGrouping,
} from '../src/shared/clawSessionList'
import { sameListedChat } from '../src/shared/transcript'
import { snoozeTimes } from '../src/shared/clawSession'

const now = Date.UTC(2026, 0, 14, 12)
const hour = 3600000
const day = (time: number) => new Date(time).toISOString().slice(0, 10)
const chat = (id: string, claw: Partial<ClawFacts> = {}, more: Record<string, unknown> = {}) => ({
  row: { id, source: 'OpenClaw', claw: { zone: 'other', ...claw } },
  bot: { id: 'otto', name: 'Otto' },
  time: now - hour,
  ...more,
})
const layout = (
  rows: ReturnType<typeof chat>[],
  grouping: ClawGrouping = 'zones',
  groups = [{ id: 'g1', name: 'Garden' }],
) =>
  clawSections(rows, { grouping, groups, day, now }).map((s) => [
    s.title,
    s.entries.map((e) => e.row.id),
    !!s.closed,
  ])

test('A chat’s kind comes from its key, worktree, room or messaging channel', () => {
  const kind = (key: string, row = {}) => sessionZone(row, key)
  assert.equal(kind('agent:otto:acp:one'), 'coding')
  assert.equal(kind('agent:otto:one', { kind: 'CLI' }), 'coding')
  assert.equal(kind('agent:otto:one', { worktree: { branch: 'beds' } }), 'coding')
  assert.equal(kind('agent:otto:one', { execNode: 'studio' }), 'coding')
  assert.equal(kind('agent:otto:telegram:group:42'), 'groups')
  assert.equal(kind('agent:otto:one', { room: 'Shed' }), 'groups')
  assert.equal(kind('agent:otto:telegram:direct:42'), 'messages')
  assert.equal(kind('agent:otto:webchat:direct:42'), 'other')
  assert.equal(kind('agent:otto:one', { origin: { provider: 'WhatsApp' } }), 'messages')
  assert.equal(kind('agent:otto:one', { kind: 'direct', channel: 'webchat' }), 'other')
})
test('List facts carry the group, repo, branch, host and wake time, and nothing that is empty', () => {
  assert.deepEqual(sessionFacts({ category: 'g1', snoozedUntil: now }, 'agent:otto:one'), {
    zone: 'other',
    group: 'g1',
    wakeAt: now,
  })
  assert.deepEqual(sessionFacts({ snoozedUntil: now, archived: true }, 'agent:otto:one'), { zone: 'other' })
  const row = {
    claw: sessionFacts(
      { worktree: { path: '/Users/me/beds', branch: 'spring' }, nodeHost: 'shed' },
      'agent:otto:one',
    ),
  }
  assert.deepEqual(row.claw, { zone: 'coding', repo: 'beds', branch: 'spring', host: 'shed' })
  assert.equal(codingPlace(row), 'beds ⎇ spring · shed')
  assert.equal(codingPlace({ claw: { zone: 'other', repo: 'beds' } }), '')
})
test('A coding line keeps a branch without a repo and both ends of a long branch', () => {
  const line = (claw: Partial<ClawFacts>) => codingPlace({ claw: { zone: 'coding', ...claw } })
  assert.equal(line({ branch: 'spring' }), '⎇ spring')
  assert.equal(
    line({ repo: 'beds', branch: 'feature/raised-beds-watering' }),
    'beds ⎇ feature/rai…ds-watering',
  )
  assert.equal(line({ repo: 'beds', branch: 'a'.repeat(24) }), 'beds ⎇ ' + 'a'.repeat(24))
})
test('The repo is the named one, then the worktree’s folder, then the working folder', () => {
  const repo = (row: Record<string, unknown>) => sessionFacts(row, 'agent:otto:one').repo
  assert.equal(repo({ repoName: 'press', worktree: { repo: 'beds' } }), 'press')
  assert.equal(repo({ cwd: '/Users/me', worktree: { path: '/Users/me/beds/' } }), 'beds')
  assert.equal(repo({ cwd: '/Users/me/garden/' }), 'garden')
})
test('Key parts match in any letter case', () => {
  assert.equal(sessionZone({}, 'agent:otto:Telegram:Direct:42'), 'messages')
})
test('Snoozed chats stay out of filtered lists, and job runs always have their fold', () => {
  const nap = chat('nap', { wakeAt: Date.now() + hour }).row
  assert.ok(waitsInSnoozed(nap, 'unread', ''))
  assert.ok(
    !waitsInSnoozed(nap, 'all', '') &&
      !waitsInSnoozed(nap, 'archived', '') &&
      !waitsInSnoozed(nap, 'unread', 'nap'),
  )
  assert.ok(!waitsInSnoozed(chat('up').row, 'unread', ''))
  const job = { id: 'run', source: 'cron' }
  assert.ok(listedSource(job, { runs: false }, true))
  assert.ok(!listedSource(job, { runs: false }, false))
  assert.ok(!listedSource({ id: 'one', source: 'oneshot' }, { runs: false }, true))
})
test('Recent goes by the date the list is sorted by', () => {
  const rows = [chat('old', {}, { started: now - 72 * hour }), chat('new', {}, { started: now })]
  const sections = clawSections(rows, {
    grouping: 'recent',
    groups: [],
    day,
    now,
    timeOf: (e) => Number((e as unknown as { started: number }).started),
  })
  assert.deepEqual(
    sections.map((s) => [s.title, s.entries.map((e) => e.row.id)]),
    [
      ['Today', ['new']],
      ['This Week', ['old']],
    ],
  )
})
test('Sections follow the iPhone order, with groups by id or name and snoozed chats last', () => {
  const rows = [
    chat('main', {}, { main: true }),
    chat('ask', { group: 'g1' }, { waiting: true }),
    chat('pin', { group: 'Garden' }, { pinned: true }),
    chat('plain'),
    chat('gone', { group: 'deleted' }),
    chat('dm', { zone: 'messages' }),
    chat('room', { zone: 'groups' }),
    chat('code', { zone: 'coding' }),
    chat('nap', { group: 'g1', wakeAt: now + hour }, { waiting: true }),
    chat('awake', { wakeAt: now - 1 }),
    { ...chat('run'), row: { id: 'run', source: 'cron', claw: { zone: 'other' as const } } },
  ]
  assert.deepEqual(layout(rows), [
    ['Needs you', ['ask'], false],
    ['', ['main'], false],
    ['Pinned', ['pin'], false],
    ['Garden', ['pin'], true],
    ['Side chats', ['plain', 'gone', 'awake'], false],
    ['Messages', ['dm'], false],
    ['Groups', ['room'], false],
    ['Coding', ['code'], true],
    ['Snoozed', ['nap'], true],
    ['Automation sessions', ['run'], true],
  ])
  assert.deepEqual(
    layout(rows, 'flat').map(([title]) => title),
    ['Needs you', '', 'Pinned', 'Side chats', 'Snoozed', 'Automation sessions'],
  )
  assert.equal(
    nextWake(
      rows.map((r) => r.row),
      now,
    ),
    now + hour,
  )
})
test('Recent, Repo and Agent split the other chats', () => {
  const rows = [
    chat('a', { repo: 'beds' }),
    chat('b', { repo: 'Arbor' }, { time: now - 24 * hour, bot: { id: 'wren', name: 'Wren' } }),
    chat('c', {}, { time: now - 72 * hour }),
    chat('d', {}, { time: 0 }),
  ]
  assert.deepEqual(
    layout(rows, 'recent').map(([t, ids]) => [t, ids]),
    [
      ['Today', ['a']],
      ['Yesterday', ['b']],
      ['This Week', ['c']],
      ['Older', ['d']],
    ],
  )
  assert.deepEqual(
    layout(rows, 'repo').map(([t]) => t),
    ['Arbor', 'beds', 'Side chats'],
  )
  assert.deepEqual(
    layout(rows, 'agent').map(([t, ids]) => [t, ids]),
    [
      ['Otto', ['a', 'c', 'd']],
      ['Wren', ['b']],
    ],
  )
})
test('Snooze times skip a near evening, and Sunday has no second Monday', () => {
  const labels = (d: Date) => snoozeTimes(d).map((c) => c.label)
  assert.deepEqual(labels(new Date(2026, 0, 14, 12)), [
    'In 1 hour',
    'In 3 hours',
    'This evening',
    'Tomorrow',
    'Next week',
  ])
  assert.ok(!labels(new Date(2026, 0, 14, 17, 30)).includes('This evening'))
  assert.ok(!labels(new Date(2026, 0, 18, 12)).includes('Next week'))
  assert.equal(new Date(snoozeTimes(new Date(2026, 0, 14, 12))[4].until).getDay(), 1)
})
test('Sharing from a row compares messages on OpenClaw, where every read has a new revision', () => {
  const read = (revision: number, text: string, generation = 1) => ({
    revision,
    generation,
    rows: [{ id: 'a', role: 'user' as const, text }],
  })
  assert.ok(sameListedChat(read(1, 'Water beds'), read(2, 'Water beds'), true))
  assert.ok(!sameListedChat(read(1, 'Water beds'), read(2, 'Water trees'), true))
  assert.ok(!sameListedChat(read(1, 'Water beds'), read(1, 'Water beds', 2), true))
  assert.ok(!sameListedChat(read(1, 'Water beds'), read(2, 'Water beds'), false))
})
test('A side chat names the chat it branched from, when that chat is known', () => {
  const from = (row: Record<string, unknown>, forked?: string) =>
    cameFrom(
      { claw: sessionFacts(row, 'agent:otto:side') },
      new Map([
        ['agent:otto:beds', 'Raised beds'],
        ['agent:otto:blank', ' '],
      ]),
      forked,
    )
  assert.equal(from({ parentSessionKey: 'agent:otto:beds' }), 'Raised beds')
  assert.equal(from({ spawnedBy: 'agent:otto:main' }), 'Main chat')
  assert.equal(from({ forkedFrom: 'agent:otto:gone' }), '')
  assert.equal(from({ parentSessionKey: 'agent:otto:blank' }), '')
  assert.equal(from({}, 'agent:otto:beds'), 'Raised beds')
  assert.equal(from({ parentSessionKey: 'agent:otto:side' }), '')
  assert.equal(from({}), '')
})
