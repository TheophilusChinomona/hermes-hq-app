import assert from 'node:assert/strict'
import test from 'node:test'
import { checkOverview, checkins } from '../electron/checkins'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { startMessage, startSuggestion } from '../electron/startSuggestion'
import { decisionMark } from '../src/shared/conversationText'
import {
  cardCounts,
  cardItems,
  clockWords,
  dayAndTime,
  gatewayZone,
  nextWords,
  notInstalled,
  rowLimit,
  rowLook,
  scannedWords,
  statusLine,
  turnedOnWords,
  usageWords,
} from '../src/shared/proactivity'

const version = '0.8.0-beta.3'
const now = Date.parse('2026-12-23T15:00:00Z') // Wednesday, 9:00 AM in Chicago
const status = (extra: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) =>
  checkOverview({
    status: { version, timezone: 'America/Chicago', ...extra, settings: { enabled: true, ...settings } },
  }).status
const line = (extra?: Record<string, unknown>, settings?: Record<string, unknown>, busy = false) =>
  statusLine(status(extra, settings), busy, now, 'en-US').text

test('the status line follows the iPhone’s order and the gateway’s clock', () => {
  const next = { next_checkin: { at: '2026-12-24T08:00:00-06:00' } }
  assert.equal(line(next), 'Next check-in tomorrow, 8:00 AM')
  assert.equal(line({ ...next, quiet_hours_active: true }), 'Quiet until 8:00 AM · Next tomorrow, 8:00 AM')
  assert.equal(
    line({ quiet_hours_active: true, next_checkin: null }, { quiet_end: '07:30' }),
    'Quiet until 7:30 AM',
  )
  assert.equal(line(next, {}, true), 'Checking in now…')
  assert.equal(line({ ...next, last_checkin: { outcome: 'running' } }), 'Checking in now…')
  assert.equal(line(next, { autonomy_mode: 'observe' }), 'Keeping track quietly')
  assert.equal(line({ next_checkin: null }, { finds_go_to: 'page' }), 'Only on the Proactivity page')
  assert.equal(line({ next_checkin: null }), 'No check-in scheduled')
  assert.equal(
    line({ next_checkin: null }, { morning_checkin: false, live_radar_hours: 3 }),
    'Heads-ups only',
  )
  assert.equal(line({ ...next, paused_until: '2026-12-24T00:00:00-06:00' }), 'Paused until tomorrow')
  assert.equal(line({ ...next, paused_until: '2026-12-26T09:30:00-06:00' }), 'Paused until Saturday, 9:30 AM')
  assert.equal(line({ ...next, brief_job: 'degraded' }), 'Hermes refused the morning timer')
  assert.equal(
    line({ ...next, radar_job: 'unavailable' }, { live_radar_hours: 2 }),
    'This Hermes can’t run scheduled jobs',
  )
  assert.equal(line({ ...next, radar_job: 'unavailable' }), 'Next check-in tomorrow, 8:00 AM')
  assert.equal(
    line({ ...next, brief_job: 'degraded' }, { autonomy_mode: 'observe' }),
    'Keeping track quietly',
  )
  assert.equal(
    line({ ...next, schedule_trouble: { job: 'evening' } }),
    'Hermes refused the night-before timer',
  )
})

test('an older gateway’s next check-in is worked out from its settings and active days', () => {
  assert.equal(nextWords(status({}, { checkin_time: '08:00' }), now, 'en-US'), 'tomorrow, 8:00 AM')
  assert.equal(
    nextWords(
      status({}, { checkin_time: '08:00', midday_checkin: true, midday_time: '13:00' }),
      now,
      'en-US',
    ),
    'today, 1:00 PM',
  )
  const friday = Date.parse('2026-12-25T18:00:00Z')
  assert.equal(nextWords(status({}, { checkin_days: 'weekdays' }), friday, 'en-US'), 'Monday, 8:00 AM')
  assert.equal(nextWords(status({}, { morning_checkin: false }), now, 'en-US'), undefined)
  assert.equal(gatewayZone({ zone: 'BST', next: '2026-12-24T08:00:00+05:30' }), '+05:30')
  assert.equal(gatewayZone({ zone: 'Not/AZone', next: '' }), undefined)
  assert.equal(
    dayAndTime(Date.parse('2026-12-24T02:30:00Z'), now, '+05:30', 'at', 'en-US'),
    'tomorrow at 8:00 AM',
  )
  assert.equal(clockWords('22:00', 'en-US'), '10:00 PM')
  assert.equal(clockWords('99:00'), '99:00')
})

test('turning it on names the first check-in, and says when chats are being read', () => {
  const on = status({ next_checkin: { at: '2026-12-24T08:00:00-06:00' } })
  assert.equal(turnedOnWords(on, 'Otto', now, 'en-US'), 'First check-in tomorrow at 8:00 AM.')
  on.live!.firstScan = true
  assert.equal(
    turnedOnWords(on, 'Otto', now, 'en-US'),
    'First check-in tomorrow at 8:00 AM. It’s reading your recent chats now. Nothing is sent.',
  )
  assert.equal(turnedOnWords(status(), 'Otto', now), 'On for Otto.')
  const ago = (seconds: number) => scannedWords(new Date(now - seconds * 1000).toISOString(), now)
  assert.deepEqual(
    [ago(5), ago(300), ago(7200), ago(90000), ago(260000), scannedWords(undefined)],
    [
      'Chats scanned just now',
      'Chats scanned 5m ago',
      'Chats scanned 2h ago',
      'Chats scanned yesterday',
      'Chats scanned 3d ago',
      'No chats scanned yet',
    ],
  )
})

const overview = () =>
  checkOverview({
    status: {
      version,
      settings: { enabled: true },
      counts: { pending_tasks: 1, waiting_offers: 2, open_loops: 4 },
    },
    loops: [
      { id: 'l1', title: 'Send notes', due_at: '2026-12-22T09:00:00Z' },
      { id: 'l2', title: 'Reply', kind: 'waiting_on', counterparty: 'the studio' },
      { id: 'l3', title: 'Plan', owner: 'bot' },
    ],
    pending_offers: [
      { id: 'f1', title: 'Compare prints', why: 'You asked last week', tier: 1 },
      { id: 'f2', title: 'Form due', tier: 2, category: 'deadline' },
      { id: 'f3', title: 'Reply ready', draft_content: 'private words', tier: 1 },
      { id: 'f4', title: 'Said it', delivered_to: 'chat', said_at: '2026-12-23T09:00:00Z', tier: 1 },
    ],
    deck_tasks: [
      {
        card_id: 't1',
        status: 'pending',
        title: 'Draft the outline',
        source: 'Your chat with Ivy',
        icon: 'draft',
      },
    ],
  })

test('usage counts against its limit, and only an older plugin leaves its tasks to the chat', () => {
  assert.equal(
    usageWords(status({ budgets: { messages_used_today: 1, messages_limit_today: 3 } })),
    '1 of 3 nudges today',
  )
  assert.equal(usageWords(status({ budgets: { messages_used_today: 1 } })), '1 nudge today')
  assert.equal(
    usageWords(status({ inbox: { to_chat: false }, budgets: { offers_used_today: 2 } })),
    '2 suggestions today',
  )
  assert.equal(overview().status.live?.listsTasks, true)
  assert.equal(
    checkOverview({ status: { version, settings: {} }, deck_tasks: [] }).status.live?.listsTasks,
    true,
  )
  assert.equal(checkOverview({ status: { version, settings: {} } }).status.live?.listsTasks, false)
})

test('rows are ordered and named as on the iPhone, with one action each', () => {
  const data = overview()
  const rows = cardItems(data)
  assert.deepEqual(
    rows.map((r) => r.id),
    ['t1', 'f2', 'f1', 'f3', 'f4', 'l1', 'l2', 'l3'],
  )
  assert.deepEqual(
    rows.map((r) => rowLook(r, 'UTC', now).action),
    ['start', 'done', 'done', 'open', 'helpful', 'done', 'done', 'done'],
  )
  assert.deepEqual(
    rows.map((r) => rowLook(r, 'UTC', now).detail),
    [
      'Your chat with Ivy',
      'Time-sensitive',
      'You asked last week',
      'Waiting for you',
      'Sent to chat',
      'Overdue',
      'Waiting on the studio',
      'Bot follow-up',
    ],
  )
  assert.equal(rowLook(rows[5], 'UTC', now).tone, 'overdue')
  assert.equal(
    rowLook(
      { kind: 'loop', id: 'x', title: 'X', detail: '', due: '2026-12-24T09:00:00Z' },
      'UTC',
      now,
      'en-US',
    ).detail,
    'Due tomorrow, 9:00 AM',
  )
  assert.deepEqual(cardCounts(data), { waiting: 5, open: 4 })
  assert.deepEqual(
    cardCounts(data, (id) => id === 't1'),
    { waiting: 4, open: 4 },
  )
  assert.equal(cardItems(data, (id) => id === 't1').length, 7)
  assert.equal(JSON.stringify(data).includes('private words'), false)
  assert.deepEqual(['small', 'wide', 'large'].map(rowLimit), [1, 3, 5])
})

test('a missing plugin is told apart from a failed read, and turning on reports the first scan', async () => {
  const missing = checkins(
    async () => {
      throw new GatewayHttpError(404)
    },
    () => ['otto'],
  )
  await assert.rejects(missing({ profile: 'otto', action: 'overview' }), { message: notInstalled })
  const down = checkins(
    async () => {
      throw new GatewayHttpError(500)
    },
    () => ['otto'],
  )
  await assert.rejects(
    down({ profile: 'otto', action: 'overview' }),
    (e: Error) => e.message !== notInstalled,
  )
  const settings: Record<string, unknown> = { enabled: false }
  const service = checkins(
    async (q) => {
      if (q.method !== 'PATCH') return { status: { version, settings } }
      Object.assign(settings, q.body)
      return { ok: true, first_scan_started: true }
    },
    () => ['otto'],
  )
  const on = await service({
    profile: 'otto',
    action: 'change',
    version,
    before: { enabled: false },
    changes: { enabled: true },
  })
  assert.equal(on.status.live?.firstScan, true)
})

test('starting a task from Favorites sends the gateway’s own plan once, to the chat that was read', async () => {
  const row = {
    card_id: 't1',
    status: 'pending',
    title: 'Draft the outline',
    pitch: 'A first pass',
    action_prompt: 'Write  it\nnow',
  }
  assert.equal(
    startMessage('t1', row),
    '[Hermes HQ proactive t1: start]\nDraft the outline\n[Plan: Write it now]',
  )
  assert.equal(
    startMessage('t1', { ...row, action_prompt: '' }).split('\n')[2],
    '[Plan: Draft the outline. Context: A first pass]',
  )
  assert.deepEqual(decisionMark(startMessage('t1', row)), { kind: 'proactive', id: 't1', choice: 'start' })
  const sent: { text: string; sid?: string }[] = []
  let writable = true
  const chat = { sid: 's', generation: 3, prompts: [], running: false }
  const build = (rows: object[], open: object = chat) =>
    startSuggestion(
      {
        hasChat: (_p: string, sid?: string) => sid === 's',
        open: async () => open,
        send: async (q: { text: string }) => {
          sent.push(q)
          return { status: 'started', sid: 's' }
        },
      } as never,
      async () => ({ deck_tasks: rows }),
      {
        list: () => [],
        track: async (_entry: unknown, run: (assigned: unknown) => unknown) => run(undefined),
      } as never,
      () => {},
      { start: async (_p: string, _id: string, send: () => unknown) => send() } as never,
      () => writable,
    )
  const q = { profile: 'otto', sid: 's', generation: 3, id: 't1', title: 'Draft the outline' }
  const receipt = await build([row])(q)
  assert.equal(receipt.label, 'Start · Draft the outline')
  assert.equal(receipt.mark, '[Hermes HQ proactive t1: start]')
  assert.equal(sent.length, 1)
  for (const [rows, change, open] of [
    [[{ ...row, status: 'started' }], {}, chat],
    [[{ ...row, title: 'Other' }], {}, chat],
    [[], {}, chat],
    [[row], { sid: 'other' }, chat],
    [[row], { id: '../x' }, chat],
    [[row], { title: '' }, chat],
    [[row], { profile: 'room:x' }, chat],
    [[row], {}, { ...chat, generation: 4 }],
    [[row], {}, { ...chat, prompts: [{}] }],
    [[row], {}, { ...chat, held: true }],
  ] as const)
    await assert.rejects(build([...rows], open)({ ...q, ...change }))
  writable = false
  await assert.rejects(build([row])(q))
  assert.equal(sent.length, 1)
})
