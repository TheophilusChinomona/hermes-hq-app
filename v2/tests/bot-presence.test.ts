import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type WS from 'ws'
import { listTime } from '../src/shared/listTime'
import { browserActivity, rowBrowser } from '../src/shared/browserActivity'
import { attentionReason, browserLine, turnOutcome } from '../src/shared/botPresence'
import { followPresence, liveStep, opening, presenceOf, usePresence } from '../src/botPresence'
import { activeAgo, botStatus } from '../src/hq/bot-status'
import { BrowserActivity } from '../electron/browserActivity'
import { moreChats } from '../src/shared/moreChats'
import type { Bot, DesktopEvent, Thread } from '../src/shared/types'

const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts).getTime()

test('a list time reads as on iPhone: time, Yesterday, weekday, date, then the year', () => {
  const now = at(2026, 7, 20, 15, 0)
  assert.equal(listTime(at(2026, 7, 20, 9, 41), now, 'en'), '9:41 AM')
  assert.equal(listTime(at(2026, 7, 19, 23, 59), now, 'en'), 'Yesterday')
  assert.equal(listTime(at(2026, 7, 17, 8), now, 'en'), 'Mon')
  assert.equal(listTime(at(2026, 7, 13, 23), now, 'en'), 'Aug 13')
  assert.equal(listTime(at(2025, 7, 7, 8), now, 'en'), 'Aug 7, 2025')
  assert.equal(listTime(at(2026, 7, 19, 9), now, 'zh-Hans'), '昨天')
  assert.equal(listTime(0, now, 'en'), '')
  assert.equal(listTime(NaN, now, 'en'), '')
})

test('activity ages by whole hours and then by calendar day', () => {
  const now = at(2026, 7, 20, 15, 0)
  assert.equal(activeAgo(now - 59_000, now), 'Active now')
  assert.equal(activeAgo(now - 59 * 60_000, now), 'Active 59 min ago')
  assert.equal(activeAgo(now - 119 * 60_000, now), 'Active 1 hr ago')
  assert.equal(activeAgo(at(2026, 7, 19, 14), now), 'Active yesterday')
  assert.equal(activeAgo(at(2026, 7, 17, 23), now), 'Active 3 days ago')
})

test('a problem outranks work, and waking outranks a problem', () => {
  const all = {
    attention: 'Quota',
    waking: true,
    approval: {},
    browserLine: 'Browsing example.com',
    usingComputer: true,
    working: 'thinking' as const,
  }
  assert.equal(botStatus({ ...all, link: 'offline' }).key, 'link')
  assert.equal(botStatus(all).key, 'waking')
  assert.equal(botStatus({ ...all, waking: false }).key, 'attention')
  assert.equal(botStatus({ ...all, waking: false, attention: undefined }).key, 'approval')
  assert.equal(botStatus({ browserLine: 'x', usingComputer: true, working: 'thinking' }).key, 'browser')
  assert.equal(botStatus({ usingComputer: true, working: 'thinking' }).key, 'computer')
})

test('only a standing problem marks a bot; passing failures and stops do not', () => {
  assert.equal(attentionReason('HTTP 401 Unauthorized'), 'provider_auth_or_access')
  assert.equal(attentionReason('No LLM provider configured'), 'missing_config')
  assert.equal(attentionReason('Insufficient credits'), 'provider_quota_limit')
  assert.equal(attentionReason('429 Too many requests, quota resets soon'), undefined)
  assert.equal(attentionReason('Odd', 'agent_blocked'), 'agent_blocked')
  assert.equal(attentionReason('Odd', 'toString'), undefined)
  assert.equal(
    turnOutcome('message.complete', { status: 'error', error: 'invalid api key' }),
    'provider_auth_or_access',
  )
  assert.equal(turnOutcome('message.complete', { text: 'Done' }), 'clear')
  assert.equal(turnOutcome('message.complete', { status: 'interrupted' }), 'clear')
  assert.equal(turnOutcome('message.complete', { partial: true }), undefined)
  assert.equal(turnOutcome('tool.start', {}), undefined)
})

const list = (...browsers: unknown[]) => ({ type: 'browsers', schema: 'dispatch-browser.list.v3', browsers })
const row = (extra: object = {}) => ({
  id: 'a'.repeat(24),
  profile: 'ivy',
  session_id: 'side',
  url: 'https://www.example.com/private?q=1',
  busy: 0,
  agent_at: 100,
  control: 'bot',
  ask: '',
  ...extra,
})

test('the browser list keeps a host, never the address, and drops what it cannot trust', () => {
  const now = 100_000
  const rows = browserActivity(list(row(), row({ id: '../x' }), row({ profile: 5 }), 'junk'), now)!
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0], {
    id: 'a'.repeat(24),
    profile: 'ivy',
    driver: 'side',
    host: 'example.com',
    asking: false,
    control: 'bot',
    active: true,
    agentAt: 100,
  })
  assert.equal(JSON.stringify(rows).includes('private'), false)
  assert.equal(browserActivity(list(row()), now + 90_000)![0].active, false)
  assert.equal(browserActivity(list(row({ active: false, busy: 2 })), now)![0].active, false)
  assert.equal(browserActivity({ schema: 'other', browsers: [] }), undefined)
  assert.equal(browserActivity(null), undefined)
})

test('a row speaks for its own Bot Chat browser, or any that needs the person', () => {
  const [side] = browserActivity(list(row()), 100_000)!
  assert.equal(rowBrowser([side], 'ivy', ['main']), undefined)
  assert.equal(rowBrowser([side], 'ivy', ['side']), side)
  assert.equal(rowBrowser([{ ...side, asking: true }], 'ivy', ['main'])?.asking, true)
  assert.equal(rowBrowser([side], 'wren', ['side']), undefined)
  assert.equal(browserLine(side), 'Browsing example.com')
  assert.equal(browserLine({ ...side, host: undefined }), 'Using its browser')
  assert.equal(browserLine({ ...side, asking: true }), 'Needs you in its browser')
  assert.equal(browserLine({ ...side, asking: true, control: 'person' }), 'You’re using its browser')
  assert.equal(browserLine({ ...side, control: 'waiting' }), 'Handing you its browser…')
  assert.equal(browserLine({ ...side, active: false }), undefined)
})

test('events set and clear a bot’s own problem and its computer, never from another chat', () => {
  const bot = { id: 'ivy', name: 'Ivy', session: 'main' } as Bot
  const state = { threads: {}, bots: [bot] }
  const event = (type: string, payload: object, sid = 'main') =>
    ({ kind: 'chat', profile: 'ivy', sid, type, payload }) as unknown as DesktopEvent
  const now = () => presenceOf(usePresence.getState(), bot)
  followPresence(event('error', { message: '401 Unauthorized' }, 'side'), state)
  assert.equal(now().attention, undefined)
  followPresence(event('error', { message: '401 Unauthorized' }), state)
  assert.equal(now().attention, 'Sign in again for this bot')
  followPresence(event('tool.start', { name: 'computer_use_click' }), state)
  assert.equal(now().usingComputer, true)
  followPresence(event('message.complete', { text: 'Done' }), state)
  assert.deepEqual(now(), {
    waking: false,
    attention: undefined,
    usingComputer: false,
    browserLine: undefined,
  })
  followPresence(event('tool.start', { name: 'read_file' }), state)
  assert.equal(now().usingComputer, false)
})

test('a chat is opening only until its messages arrive, and a running tool names its step', () => {
  const thread = (extra: object) => ({ rows: [], loading: true, ...extra }) as unknown as Thread
  assert.equal(opening(thread({})), true)
  assert.equal(opening(thread({ error: 'No access' })), false)
  assert.equal(opening(thread({ rows: [{}] })), false)
  assert.equal(opening(thread({ rows: [{}], cachedAt: 5 })), true)
  const tool = { role: 'tool', name: 'read_file', pending: true, text: '' }
  assert.match(liveStep(thread({ running: true, rows: [tool] })), /^[A-Z].*…$/)
  assert.equal(liveStep(thread({ running: false, rows: [tool] })), '')
})

class Socket extends EventEmitter {
  readyState = 1
  sent: string[] = []
  send(text: string) {
    this.sent.push(text)
  }
  terminate() {
    this.readyState = 3
    this.emit('close')
  }
}
const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms))

test('the browser list is followed while shown: pings answered, drops retried, and nothing kept after', async () => {
  const sockets: Socket[] = [],
    paths: string[] = [],
    seen: number[] = []
  const follow = new BrowserActivity(
    async (path) => {
      paths.push(path)
      const socket = new Socket()
      sockets.push(socket)
      return socket as unknown as WS
    },
    async () => '/api/plugins/example',
    (rows) => seen.push(rows.length),
    [1],
  )
  follow.watch(true)
  follow.watch(true)
  await tick()
  assert.deepEqual(paths, ['/api/plugins/example/activity'])
  sockets[0].emit('message', '{"type":"ping"}')
  assert.deepEqual(sockets[0].sent, ['{"type":"pong"}'])
  sockets[0].emit('message', JSON.stringify(list(row())))
  // A window that reloaded asks again and is told what is already known, without a second dial.
  seen.length = 0
  follow.watch(true)
  assert.deepEqual([seen, sockets.length], [[1], 1])
  sockets[0].emit('message', 'not json')
  await tick(15)
  assert.equal(sockets.length, 2)
  assert.deepEqual(seen, [1, 0])
  follow.watch(false)
  await tick(15)
  assert.equal(sockets.length, 2)
  assert.equal(sockets[1].readyState, 3)
})

test('an add-on installed later is found the next time a view asks', async () => {
  let base: string | undefined,
    dials = 0
  const follow = new BrowserActivity(
    async () => {
      dials++
      return new Socket() as unknown as WS
    },
    async () => base,
    () => {},
    [1],
  )
  follow.watch(true)
  await tick()
  base = '/api/plugins/example'
  follow.watch(true)
  follow.watch(true)
  await tick()
  assert.equal(dials, 1)
  follow.close()
})

test('without the browser add-on nothing is dialled', async () => {
  let dials = 0
  const follow = new BrowserActivity(
    async () => {
      dials++
      throw Error('no')
    },
    async () => undefined,
    () => {},
    [1],
  )
  follow.watch(true)
  await tick(15)
  follow.close()
  assert.equal(dials, 0)
})

test('two windows share one browser feed, and it returns with the gateway for both', async () => {
  const sockets: { closed: boolean }[] = []
  class Feed extends EventEmitter {
    closed = false
    readyState = 1
    terminate() {
      this.closed = true
      this.emit('close')
    }
    send() {}
  }
  const seen: number[] = []
  const follow = new BrowserActivity(
    async () => {
      const socket = new Feed()
      sockets.push(socket)
      return socket as unknown as WS
    },
    async () => '/api/plugins/example',
    (rows) => seen.push(rows.length),
    [1],
  )
  const main = {},
    tasks = {}
  follow.watch(true, main)
  follow.watch(true, tasks)
  await tick()
  assert.equal(sockets.length, 1)
  // The chat list is hidden while the separate Tasks window still shows a task.
  follow.watch(false, main)
  assert.equal(sockets[0].closed, false)
  follow.close()
  assert.equal(sockets[0].closed, true)
  follow.resume()
  follow.resume()
  await tick()
  assert.equal(sockets.length, 2)
  follow.watch(false, tasks)
  assert.equal(sockets[1].closed, true)
  follow.resume()
  await tick()
  assert.equal(sockets.length, 2)
})

test('search offers every chat only when some are not listed', () => {
  assert.equal(moreChats(5, [{ total: 5 }]), undefined)
  assert.equal(moreChats(10, [{ total: 15 }, { total: 8 }]), '23')
  assert.equal(moreChats(5, [{ total: 40, cursor: 'next' }]), '40+')
  assert.equal(moreChats(3, [{ total: 3, cursor: 'next' }]), '3+')
})
