import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chatCommands,
  dockCommands,
  goCommands,
  menuState,
  restoreWindow,
  titleAction,
} from '../electron/desktopMenu'
import type { DesktopMenu } from '../src/shared/desktop'

test('Mac window restoration supports negative display coordinates and clamps resized and disconnected displays', () => {
  const main = { width: 1180, height: 800, x: 0, y: 31 }
  const left = { width: 1400, height: 970, x: -1400, y: -90 }
  const restore = (raw: unknown) => restoreWindow(raw, [main, left], main)
  assert.deepEqual(restore({ width: 1000, height: 860, x: -1340, y: 0 }), {
    width: 1000,
    height: 860,
    x: -1340,
    y: 0,
  })
  assert.deepEqual(restore({ width: 1600, height: 1040, x: -1450, y: -120 }), left)
  assert.deepEqual(restore({ width: 850, height: 740, x: 2570, y: 160 }), { width: 850, height: 740 })
  assert.deepEqual(restore({ width: 85, height: 32, x: 1110, y: 770 }), {
    width: 520,
    height: 500,
    x: 660,
    y: 331,
  })
  assert.deepEqual(restore({ width: 'bad', height: 980, x: 100, y: 60 }), { width: 1180, height: 800 })
  assert.deepEqual(restore(undefined), { width: 1180, height: 800 })
})

test('title bar prefers the modern Mac double-click action, falling back to the legacy choice', () => {
  assert.equal(titleAction('None', true), 'none')
  assert.equal(titleAction('Minimize'), 'minimize')
  assert.equal(titleAction('Maximize', true), 'zoom')
  assert.equal(titleAction('Fill', true), 'zoom')
  assert.equal(titleAction('', true), 'minimize')
  assert.equal(titleAction(''), 'zoom')
})

test('Dock and Go actions follow current device capability, filter repeats and keep Talk commands scoped', () => {
  const events: string[] = []
  const dispatch = (name: string) => events.push(name)
  const basic = {
    ready: true,
    places: [],
    recent: [
      { id: 'room', label: 'Design', room: true },
      { id: 'jasper', label: 'Jasper' },
      { id: 'jasper', label: 'Another' },
    ],
  }
  const simple = menuState(basic)
  assert.equal(simple.recent?.length, 2)
  assert.deepEqual(
    dockCommands(simple, dispatch).map((i) => i.label),
    ['New Chat', 'Open Design', 'Open Jasper', 'Search Sessions', 'Gateways'],
  )
  assert(!goCommands(simple, dispatch).some((i) => i.label === 'Favorites'))
  const full = menuState({ ...basic, canMemo: true, canUseFavorites: true, canUseTasks: true, talk: 'muted' })
  const commands = dockCommands(full, dispatch)
  assert(goCommands(full, dispatch).some((i) => i.label === 'Favorites'))
  for (const label of [
    'Unmute Talk',
    'End Talk',
    'Record Voice Memo for Jasper',
    'Open Design',
    'Favorites',
    'Tasks',
  ]) {
    const item = commands.find((i) => i.label === label)
    assert(item?.click)
    item.click({} as never, undefined, {} as never)
  }
  assert.deepEqual(events, [
    'desk.talkMute',
    'desk.talkEnd',
    'desk.memo.jasper',
    'desk.recent.room',
    'desk.go.quick-actions',
    'desk.go.tasks',
  ])
})

test('the Chat menu offers only what the open chat can do, and End Talk borrows Export’s key only during a call', () => {
  const basic = { ready: true, places: [] }
  const labels = (state: unknown, mac = true) =>
    chatCommands(menuState(state as DesktopMenu), () => {}, undefined, mac).filter(
      (item) => item.type !== 'separator',
    )
  const empty = labels(basic)
  assert.equal(empty.length, 15)
  assert(empty.every((item) => item.enabled === false))
  assert(empty.some((item) => item.label === 'Talk'))
  const chat = {
    name: 'Ivy',
    can: ['talk', 'pin', 'unread', 'readAloud', 'wipe', 5],
    pinned: true,
    unread: 'yes',
    readAloud: true,
  }
  const items = labels({ ...basic, chat })
  const find = (label: string) => items.find((item) => item.label === label)!
  assert.equal(find('Talk to Ivy').accelerator, 'CmdOrCtrl+Shift+T')
  assert.equal(find('Unpin').enabled, true)
  assert.equal(find('Mark as Unread').enabled, true)
  assert.equal(find('Read Replies Aloud').checked, true)
  assert.equal(find('Rename…').enabled, false)
  assert.equal(find('End Talk').enabled, false)
  assert.equal(find('End Talk').accelerator, undefined)
  const live = labels({ ...basic, chat, talk: 'muted' })
  assert.equal(live.find((item) => item.label === 'End Talk')?.accelerator, 'CmdOrCtrl+Shift+E')
  assert(live.some((item) => item.label === 'Unmute Talk' && item.enabled))
  assert.equal(labels(basic, false).find((item) => item.label === 'Choose Model…')?.accelerator, 'Ctrl+Alt+M')
  assert.equal(menuState({ ...basic, chat: { name: 'Ivy' } } as unknown as DesktopMenu).chat, undefined)
  assert.equal(menuState({ ...basic, chat: { name: 'I\nvy', can: [] } }).chat?.name, '')
})
