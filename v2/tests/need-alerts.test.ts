import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HermesUpdates } from '../electron/hermesUpdates'
import {
  updateAlert,
  updateEnding,
  updateHeadline,
  updateLine,
  type HermesUpdateRun,
} from '../src/shared/hermesUpdate'
import type { HttpRequest } from '../electron/gatewayHttp'
import { browserEntry } from '../src/shared/activityPill'
import { browserActivity, chatBrowser, type BrowserActivity } from '../src/shared/browserActivity'
import { BrowserAsks, browserNotice, callNotice, updateNotice } from '../src/shared/needNotices'
import { noticeAction, type NotificationPrefs } from '../src/shared/notifications'

const prefs: NotificationPrefs = {
  notifications: true,
  showBody: false,
  muted: ['ivy'],
  muteUntil: {},
  disabledAlerts: [],
  approvalActions: false,
}
const row = (extra: object = {}) =>
  browserActivity({
    schema: 'dispatch-browser.list.v3',
    browsers: [
      {
        id: 'a'.repeat(24),
        profile: 'ivy',
        session_id: 'side',
        url: 'https://example.com/private',
        busy: 0,
        active: true,
        agent_at: 100,
        control: 'bot',
        ask: '',
        ...extra,
      },
    ],
  })![0]

test('a browser ask is told once, again when it changes, and never after a reconnect', () => {
  const asks = new BrowserAsks()
  assert.equal(asks.read([row()]).asks.length, 0)
  assert.equal(asks.read([row({ ask: 'Enter the code' })]).asks.at(-1)?.profile, 'ivy')
  assert.equal(asks.read([row({ ask: 'Enter the code' })]).asks.length, 0)
  assert.equal(asks.read([]).asks.length, 0)
  assert.equal(asks.read([row({ ask: 'Enter the code' })]).asks.length, 0)
  assert.equal(asks.read([row({ ask: 'Solve the check' })]).asks.at(-1)?.ask, 'Solve the check')
  const taken = asks.read([row({ ask: 'Solve the check', control: 'person' })])
  assert.equal(taken.asks.length, 0)
  assert.equal(taken.over.length, 1)
  assert.equal(asks.read([row({ ask: 'Solve the check' })]).asks.at(-1)?.ask, 'Solve the check')
  const two = asks.read([
    row({ id: 'b'.repeat(24), ask: 'Old', agent_at: 5 }),
    row({ id: 'c'.repeat(24), ask: 'New', agent_at: 9 }),
  ])
  assert.deepEqual(
    two.asks.map((item) => item.ask),
    ['Old', 'New'],
  )
})

test('a browser alert ignores a mute, obeys the Questions switch and never shows the page', () => {
  const notice = browserNotice(row({ ask: 'Enter the code' }), 'Ivy', prefs)!
  assert.equal(notice.title, 'Ivy')
  assert.equal(notice.detail, 'Needs you in its browser')
  assert.equal(noticeAction(notice), 'need.browser')
  assert.doesNotMatch(JSON.stringify(notice), /private/)
  assert.equal(
    browserNotice(row({ ask: 'x' }), 'Ivy', { ...prefs, disabledAlerts: ['questions'] }),
    undefined,
  )
  assert.equal(browserNotice(row({ ask: 'x' }), 'Ivy', { ...prefs, notifications: false }), undefined)
})

test('the chat chip names the site, who has the browser and when it needs the person', () => {
  const words = (extra: object) => browserEntry(row(extra), 'Ivy', false)!
  assert.equal(words({}).words, 'Browsing example.com')
  assert.equal(words({ url: '' }).words, 'Using its browser')
  assert.equal(words({ control: 'person' }).words, 'You’re using Ivy’s browser')
  assert.equal(words({ control: 'waiting' }).words, 'Handing you the browser…')
  const ask = words({ ask: 'Enter the code' })
  assert.deepEqual([ask.words, ask.attention, ask.running], ['Ivy needs you in its browser', true, false])
  assert.equal(browserEntry(undefined, 'Ivy', true)!.words, 'Browsing')
  assert.equal(browserEntry(undefined, 'Ivy', false), undefined)
})

test('a chat speaks only for the browser it drives, and keeps it between calls until the turn ends', () => {
  const quiet = row({ active: false })
  const pick = (rows: BrowserActivity[], ids: string[], showing?: string, running = false) =>
    chatBrowser(rows, 'ivy', ids, showing, running)?.id
  assert.equal(pick([row()], ['side']), 'a'.repeat(24))
  assert.equal(pick([row()], ['main']), undefined)
  assert.equal(pick([quiet], ['side'], 'a'.repeat(24), true), 'a'.repeat(24))
  assert.equal(pick([quiet], ['side'], 'a'.repeat(24)), undefined)
  assert.equal(pick([quiet], ['side'], undefined, true), undefined)
})

test('a call question opens its call, and its words stay private unless previews are on', () => {
  const event = {
    kind: 'callAsked' as const,
    profile: 'ivy',
    sid: 'main',
    call: 'call-1',
    question: { id: 'q1', text: 'Is Tuesday fine?' },
  }
  const quiet = callNotice(event, prefs)!
  assert.equal(quiet.title, 'Phone Call')
  assert.doesNotMatch(quiet.detail, /Tuesday/)
  assert.deepEqual([noticeAction(quiet), quiet.sid, quiet.item], ['need.call', 'main', 'call-1'])
  assert.equal(
    callNotice(event, { ...prefs, showBody: true })!.detail,
    'The assistant on your call asks: Is Tuesday fine?',
  )
  assert.equal(callNotice({ ...event, question: undefined }, prefs), undefined)
})

const say = (key: string) => key
type Ending = Parameters<typeof updateEnding>[0]
const ended: Ending = {
  code: 0,
  receipt: { outcome: 'success' },
  lines: [],
  before: '0.22.5',
  after: 'v0.23.0',
}
const words = (run: HermesUpdateRun) => ({ title: updateHeadline(run, say), detail: updateLine(run, say)! })
const told = (q: Ending) =>
  words({ name: 'Studio', phase: 'ended', steps: [], end: updateEnding(q) } as unknown as HermesUpdateRun)
test('an update alert only claims a version that really changed', () => {
  assert.deepEqual(told(ended), {
    title: 'Updated to 0.23.0',
    detail: 'Studio is back and running the new Hermes.',
  })
  assert.equal(told({ ...ended, after: 'v0.22.5' }).title, 'Still on 0.22.5')
  assert.equal(told({ ...ended, after: '' }).title, 'Couldn’t Confirm the Version')
  const failed = told({
    ...ended,
    after: '0.22.5',
    code: 1,
    receipt: { outcome: 'failed' },
    lines: ['Starting', '✗ No space left', 'done'],
  })
  assert.deepEqual(failed, { title: 'The Update Didn’t Finish', detail: 'No space left' })
  assert.equal(updateNotice(failed, prefs)!.title, 'The Update Didn’t Finish')
  assert.equal(noticeAction(updateNotice(failed, prefs)!), 'need.update')
  assert.equal(updateNotice(failed, { ...prefs, disabledAlerts: ['work'] }), undefined)
  assert.equal(updateNotice(failed, { ...prefs, notifications: false }), undefined)
  assert.equal(
    told({ ...ended, after: '0.22.5', code: 2, receipt: undefined }).detail,
    'Hermes stopped with an error (exit 2).',
  )
})

test('an update alert opens the update of its own gateway', () => {
  const notice = updateNotice({ title: 'Updated to 0.23.0', detail: '', gateway: 'studio', at: 5 }, prefs)!
  assert.deepEqual([notice.eventId, notice.item, notice.occurrence], ['hermes-update:studio', 'studio', '5'])
  assert.equal(updateNotice({ title: '', detail: '', gateway: '', at: 5 }, prefs)!.item, undefined)
})

const run = { profile: 'default', operation: 'hermes-update' as const, actionId: 'update-0001' }
/** Follows an update that Status & Maintenance started. */
function follow(http: (q: HttpRequest) => Promise<object>) {
  const results: HermesUpdateRun[] = []
  const paths: string[] = []
  const center = new HermesUpdates({
    http: () => async (q) => {
      paths.push(q.method ?? 'GET')
      return (await http(q)) as Record<string, unknown>
    },
    about: () => ({ name: 'Studio', address: 'studio.example.com' }),
    gateways: () => ['studio'],
    locked: () => false,
    botName: (_, profile) => profile,
    changed: () => {},
    ended: (row) => {
      results.push(row)
    },
    wait: () => new Promise(setImmediate),
  })
  center.adopt('studio', run, JSON.stringify({ version: '0.22.5' }))
  return { center, results, paths }
}
function answers(list: (() => object)[]) {
  return async (q: HttpRequest): Promise<object> => {
    if (q.path === '/api/status') return { version: list.length ? '0.22.5' : '0.23.0' }
    const next = list.length > 1 ? list.shift()! : list[0]
    const value = next?.() ?? {}
    if ((value as { running?: boolean }).running === false) list.length = 0
    return value
  }
}
const status = (extra: object) => () => ({
  name: 'hermes-update',
  action_id: run.actionId,
  lines: [],
  ...extra,
})
const until = async (test: () => boolean) => {
  for (let i = 0; i < 400 && !test(); i++) await new Promise((done) => setTimeout(done, 5))
}

test('an update is followed through the gateway restart and told once', async () => {
  const { results, paths } = follow(
    answers([
      status({ running: true }),
      () => {
        throw Error('offline')
      },
      status({ running: false, exit_code: 0 }),
    ]),
  )
  await until(() => results.length > 0)
  assert.deepEqual(
    results.map((r) => words(r).title),
    ['Updated to 0.23.0'],
  )
  assert.ok(paths.every((method) => method === 'GET'))
})

test('the receipt says what is still owed, and an install the gateway does not run yet', async () => {
  const finished = (after: string, summary: object) =>
    follow(async (q) =>
      q.path === '/api/status'
        ? { version: after }
        : q.path === '/api/hermes/update/receipt'
          ? { summary }
          : status({ running: false, exit_code: 0 })(),
    )
  const owed = finished('0.23.0', {
    outcome: 'success',
    post_version: '0.23.0',
    user_action: { step: 'Restart the messaging service' },
  })
  await until(() => owed.results.length > 0)
  assert.equal(words(owed.results[0]).detail, 'Restart the messaging service')
  const behind = finished('v0.22.5', { outcome: 'success', post_version: '0.23.0' })
  await until(() => behind.results.length > 0)
  assert.deepEqual(words(behind.results[0]), {
    title: 'Still on 0.22.5',
    detail:
      'Hermes says it installed 0.23.0, but Studio still reports 0.22.5. Restarting Hermes may finish it.',
  })
  assert.equal(updateNotice(words(behind.results[0]), prefs)!.detail, words(behind.results[0]).detail)
})

test('a gateway that forgot the run after its restart is judged by its saved receipt', async () => {
  const { results } = follow(async (q) => {
    if (q.path === '/api/status') return { version: '0.22.5' }
    if (q.path === '/api/hermes/update/receipt')
      return { summary: { outcome: 'failed', user_action: { step: 'Free some space' } } }
    return { name: 'hermes-update', action_id: 'update-0002', running: false, lines: [] }
  })
  await until(() => results.length > 0)
  assert.deepEqual(results.map(words), [{ title: 'The Update Didn’t Finish', detail: 'Free some space' }])
})

test('a cancelled update is marked so no alert is sent, and a forgotten gateway says nothing', async () => {
  const cancelled = follow(async (q) =>
    q.path === '/api/status' ? { version: '0.22.5' } : status({ running: false, cancelled: true })(),
  )
  await until(() => cancelled.results.length > 0)
  assert.equal(updateAlert(cancelled.results[0], false), false)
  assert.equal(updateAlert({ ...cancelled.results[0], end: { kind: 'updated', version: '1' } }, false), true)
  assert.equal(updateAlert({ ...cancelled.results[0], end: { kind: 'updated', version: '1' } }, true), false)
  const closed = follow(answers([status({ running: true })]))
  closed.center.forget('studio')
  await new Promise((done) => setTimeout(done, 60))
  assert.equal(closed.results.length, 0)
})
