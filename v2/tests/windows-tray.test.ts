import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Menu, MenuItemConstructorOptions } from 'electron'
import { hidesOnClose, NotificationAreaIcon } from '../electron/windowsTray'

test('only the last window hides, and only when there is a way back and the app is not quitting', () => {
  const close = { packaged: true, quitting: false, windows: 1, tray: true }
  assert.equal(hidesOnClose(close), true)
  for (const change of [{ packaged: false }, { quitting: true }, { windows: 2 }, { tray: false }])
    assert.equal(hidesOnClose({ ...close, ...change }), false)
})

test('the icon near the clock opens, quits and explains itself once', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-tray-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const calls: string[] = []
  const handlers = new Map<string, () => void>()
  let items: MenuItemConstructorOptions[] = []
  let tip = ''
  let gone = false
  const icon = new NotificationAreaIcon({
    name: 'HQ',
    noteFile: join(dir, 'note'),
    text: (key) => key,
    open: () => calls.push('open'),
    quit: () => calls.push('quit'),
    menu: (rows) => ((items = rows), {} as Menu),
    tray: () => ({
      on: (name: string, run: () => void) => void handlers.set(name, run),
      setToolTip: (value: string) => void (tip = value),
      setContextMenu: () => {},
      displayBalloon: () => void calls.push('note'),
      isDestroyed: () => gone,
      destroy: () => void (gone = true),
    }) as never,
  })
  assert.equal(icon.shown, false)
  icon.hidden()
  icon.start()
  assert.equal(icon.shown, true)
  icon.unread(2)
  assert.equal(tip, 'HQ · 2 unread')
  icon.unread(0)
  assert.equal(tip, 'HQ')
  icon.hidden()
  icon.hidden()
  handlers.get('click')!()
  ;(items[0].click as () => void)()
  ;(items[2].click as () => void)()
  assert.deepEqual(calls, ['note', 'open', 'open', 'quit'])
  icon.close()
  assert.equal(icon.shown, false)
})
