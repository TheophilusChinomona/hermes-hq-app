import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MenuItemConstructorOptions as Item } from 'electron'
import {
  elapsed,
  elsewhere,
  LiveFollower,
  readProgress,
  type LiveProgress,
  type LiveRow,
} from '../src/shared/liveProgress'
import { MenuBarProgress, progressLine } from '../electron/menuBarProgress'

const now = 1_800_000_000_000
const chat = (id: string, extra = {}) => ({
  id,
  kind: 'chat' as const,
  profile: 'otto',
  name: 'Otto',
  sid: id,
  ...extra,
})
test('a run keeps its start and last step, and a finished one stays only while the person is away', () => {
  const f = new LiveFollower()
  assert.partialDeepStrictEqual(
    f.update([chat('a', { step: 'Reading notes.txt…' })], () => false, true, now),
    [{ state: 'running', since: now }],
  )
  assert.partialDeepStrictEqual(
    f.update([chat('a')], () => false, true, now + 90_000),
    [{ step: 'Reading notes.txt…', since: now }],
  )
  assert.partialDeepStrictEqual(
    f.update([], () => true, true, now + 100_000),
    [{ state: 'failed', ended: now + 100_000 }],
  )
  assert.equal(f.next(now + 100_000), 15 * 60_000)
  assert.equal(f.update([], () => true, false, now + 101_000).length, 0)
  // A quick reply leaves after a minute.
  f.update([chat('b')], () => false, true, now)
  assert.equal(f.update([], () => false, true, now + 5000)[0].state, 'done')
  assert.equal(f.update([], () => false, true, now + 64_999).length, 1)
  assert.equal(f.update([], () => false, true, now + 65_000).length, 0)
  // The next run in the same chat starts its own clock.
  f.update([chat('c')], () => false, true, now)
  f.update([], () => false, true, now + 1000)
  assert.partialDeepStrictEqual(
    f.update([chat('c')], () => false, true, now + 2000),
    [{ state: 'running', since: now + 2000 }],
  )
})
test('time reads as a clock', () => {
  assert.deepEqual([0, 65_000, 3_725_000, -5].map(elapsed), ['0:00', '1:05', '1:02:05', '0:00'])
})
test('a window’s words are rebuilt before they reach the menu bar', () => {
  const read = readProgress(
    {
      rows: [
        {
          ...chat('a'),
          name: 'Ot\nto‮',
          step: 'x'.repeat(300),
          since: now + 9e9,
          state: 'running',
          extra: 1,
        },
        { ...chat('a'), state: 'running' },
        { ...chat('b'), kind: 'file', state: 'running' },
        null,
        { id: 4 },
      ],
      talk: { name: 7, muted: 'yes' },
    },
    now,
  )
  assert.equal(read.rows.length, 1)
  assert.equal(read.rows[0].name, 'Ot to')
  assert.equal(read.rows[0].step!.length, 80)
  assert.equal(read.rows[0].since, now)
  assert.equal(Object.hasOwn(read.rows[0], 'extra'), false)
  assert.deepEqual(read.talk, { name: 'Talk', since: now, muted: false })
  assert.deepEqual(readProgress('x'), { rows: [] })
})

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now })
  const dir = mkdtempSync(join(tmpdir(), 'hq-menu-bar-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  type Fake = { title: string; tip: string; open: () => Item[] | (() => void); gone: boolean }
  const items: Fake[] = [],
    did: string[] = []
  const create = () => {
    const item: Fake = { title: '', tip: '', open: () => [], gone: false }
    items.push(item)
    return {
      setTitle: (v: string) => void (item.title = v),
      setToolTip: (v: string) => void (item.tip = v),
      onOpen: (v: Fake['open']) => void (item.open = v),
      destroy: () => void (item.gone = true),
    }
  }
  const make = () => new MenuBarProgress(join(dir, 'choice.json'), create, () => did.push('quit'))
  const bar = make()
  t.after(() => bar.dispose())
  const publish = (gateway: string, value: LiveProgress) =>
    bar.publish(gateway, value, {
      name: gateway || 'This Mac',
      open: (row) => did.push('open ' + row.id),
      command: (action) => did.push(gateway + action),
      show: () => did.push('show'),
    })
  return { bar, make, publish, did, shown: () => items.filter((item) => !item.gone) }
}
const row = (id: string, extra: Partial<LiveRow> = {}): LiveRow => ({
  ...chat(id),
  state: 'running',
  since: now,
  ...extra,
})
const labels = (menu: unknown) => (menu as Item[]).map((item) => item.label ?? '-')
test('one item gathers every window, counts them and opens the chosen chat', (t) => {
  const { publish, shown, did, bar } = setup(t)
  publish('', { rows: [row('a', { step: 'Reading notes.txt…' })] })
  assert.equal(shown()[0].title, '0:00')
  t.mock.timers.tick(65_000)
  assert.equal(shown()[0].title, '1:05')
  publish('Studio', { rows: [row('b', { name: 'Ivy', title: 'Plan', kind: 'job', since: now + 5000 })] })
  assert.equal(shown().length, 1)
  assert.equal(shown()[0].title, '2')
  const menu = shown()[0].open() as Item[]
  assert.deepEqual(labels(menu), [
    'Otto · Reading notes.txt… · 1:05 — This Mac',
    'Ivy · Plan · Running · 1:00 — Studio',
    '-',
    'Open HQ',
    'Quit HQ',
  ])
  ;(menu[1].click as () => void)()
  assert.deepEqual(did, ['open b'])
  publish('', { rows: [] })
  bar.forget('Studio')
  assert.equal(shown().length, 0)
})
test('a call leads with its time, Mute and End, even with progress turned off', (t) => {
  const { publish, shown, did, bar, make } = setup(t)
  assert.deepEqual(bar.settings(), { on: true, grouped: true })
  bar.settings({ on: false })
  assert.deepEqual(make().settings(), { on: false, grouped: true })
  assert.throws(() => bar.settings({ on: 'no' as never }))
  publish('', { rows: [row('a')] })
  assert.equal(shown().length, 0)
  publish('', { rows: [row('a')], talk: { name: 'Otto', since: now - 5000, muted: true } })
  assert.equal(shown()[0].title, 'Muted 0:05')
  const menu = shown()[0].open() as Item[]
  assert.deepEqual(labels(menu).slice(0, 4), ['Muted · Otto · 0:05', 'Unmute Talk', 'End Talk', '-'])
  ;(menu[2].click as () => void)()
  assert.deepEqual(did, ['desk.talkEnd'])
})
test('ungrouped runs get an item each, and a click opens the chat', (t) => {
  const { publish, shown, did, bar } = setup(t)
  bar.settings({ grouped: false })
  publish('', {
    rows: ['a', 'b', 'c', 'd', 'e'].map((id, i) => row(id, { since: now + i, name: 'Otto ' + id })),
  })
  assert.equal(shown().length, 4)
  assert.equal(shown()[0].title, 'Otto a 0:00')
  const open = shown()[1].open()
  assert.equal(typeof open, 'function')
  ;(open as () => void)()
  assert.deepEqual(did, ['open b'])
})
test('a finished line keeps the time it took', () => {
  assert.equal(
    progressLine(row('a', { state: 'done', ended: now + 61_000 }), now + 900_000),
    'Otto · Done · 1:01',
  )
  assert.equal(progressLine(row('a', { state: 'failed', ended: now }), now), 'Otto · Failed · 0:00')
})

test('a reply in a chat this window never opened is followed, and an open one is not listed twice', () => {
  const bots = [
    { id: 'otto', name: 'Otto' },
    { id: 'juno', name: 'Juno', hidden: true },
  ]
  const working = [
    { profile: 'otto', sid: 'phone' },
    { profile: 'otto', sid: 'open' },
    { profile: 'juno', sid: 'x' },
    { profile: 'gone', sid: 'y' },
  ]
  const threads = {
    a: { profile: 'otto', sid: 'live-1', storedId: 'open' },
    b: { profile: 'otto', sid: 'phone', old: true },
  }
  assert.deepEqual(
    elsewhere<{ profile: string; sid: string; old?: boolean }>(
      threads,
      bots,
      working,
      (thread) => !thread.old,
    ).map((row) => [row.name, row.sid]),
    [['Otto', 'phone']],
  )
})
