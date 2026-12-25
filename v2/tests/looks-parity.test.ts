import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { backdropGroups, canBlur, drawnBackdrop, isBackdrop } from '../src/shared/backdrops'
import { clearBackgrounds, wallpaper } from '../src/shared/wallpaper'
import { darkOnly, themeGroups, themeNote } from '../src/shared/themeCards'
import { themesFor } from '../src/shared/macTheme'
import { preferenceResults } from '../src/settingsSearch'
import type { HostInfo } from '../src/shared/types'
import type { Preferences } from '../src/store'

// The Windows build machine holds only this folder, not the iPhone app.
const iphone = '../App/Theme/BackdropPresets.swift'
test('every built-in wallpaper has the iPhone’s id and is drawn or has its pictures', { skip: !existsSync(iphone) }, () => {
  const source = readFileSync(iphone, 'utf8')
  const ids = [...source.slice(0, source.indexOf('init?(stored')).matchAll(/^ {4}case (.+)$/gm)].flatMap(
    ([, list]) => list.split(', '),
  )
  const mine = backdropGroups.flatMap(([, , rows]) => rows.map(([id]) => id))
  assert.deepEqual([...mine].sort(), ids.sort())
  for (const id of mine)
    for (const dark of [false, true]) {
      const drawn = drawnBackdrop({ preset: id }, dark)
      const files = ['', 'tiles/', 'soft/'].map((dir) =>
        existsSync('assets/wallpapers/' + dir + id + (dark ? '-dark' : '-light') + '.avif'),
      )
      assert.deepEqual(files, Array(3).fill(!drawn), id)
      assert.equal(canBlur(id), !drawn, id)
    }
  assert.equal(isBackdrop('constructor'), false)
  assert.match(drawnBackdrop({ color: '#336699' }, false)!, /oklch\(from #336699/)
  assert.equal(drawnBackdrop({ color: 'url(x)' }, false), undefined)
})

test('one background is chosen at a time, and a bad saved value draws nothing', () => {
  const chat = (wallpapers: object, background?: string, lines = false) =>
    wallpaper({ wallpapers, chatStyle: background ? { background } : {} } as never, 'chat', lines)
  assert.deepEqual(chat({ chat: { preset: 'photoLake', blur: true } }), {
    kind: 'preset',
    preset: 'photoLake',
    photo: undefined,
    dim: 30,
    blur: true,
    follow: false,
  })
  assert.equal(chat({ chat: { color: '#12AB90' } }).color, '#12AB90')
  assert.equal(chat({ chat: { preset: 'nope', color: 'red' } }, 'dots').kind, 'dots')
  assert.equal(chat({ chat: { photo: 'one', preset: 'aurora' } }).kind, 'photo')
  assert.equal(chat({ app: { preset: 'aurora' } }).preset, 'aurora')
  assert.equal(chat({ app: { preset: 'aurora' } }).follow, true)
})

test('OpenClaw’s desktop look draws lines until someone chooses otherwise', () => {
  const kind = (wallpapers: object, background?: string) =>
    wallpaper({ wallpapers, chatStyle: background ? { background } : {} } as never, 'chat', true)
  assert.deepEqual(kind({}), { kind: 'lines', photo: undefined, dim: 0, blur: false, follow: false })
  // A background picked before the lines existed stays.
  assert.equal(kind({}, 'grid').kind, 'grid')
  assert.equal(kind({ chat: { preset: 'dunes' } }).kind, 'preset')
  assert.equal(kind({ lookLines: false }).kind, 'plain')
  assert.equal(kind({ lookLines: true, chat: { preset: 'dunes' } }).kind, 'lines')
  assert.equal(
    wallpaper({ wallpapers: { lookLines: true }, chatStyle: {} } as never, 'app', true).kind,
    'plain',
  )
  assert.equal(kind(clearBackgrounds(false, { lookLines: false, chat: { preset: 'dunes' } })).kind, 'lines')
})

test('theme cards cover every theme once, with a line for each', () => {
  for (const claw of [false, true]) {
    const cards = themeGroups(claw).flatMap((group) => group.themes.map((theme) => theme.id))
    assert.deepEqual(
      [...cards].sort(),
      themesFor(claw)
        .map((theme) => theme.id)
        .sort(),
    )
    for (const id of cards) assert.ok(themeNote(id), id)
  }
  assert.deepEqual(
    themesFor(false)
      .filter(darkOnly)
      .map((theme) => theme.id),
    ['midnight', 'ember', 'mono', 'slate', 'cyberpunk', 'lobster'],
  )
})

test('settings search finds the new look and progress settings where they exist', () => {
  const prefs = { showSteps: true, notifications: true, appearance: {} } as Preferences
  const names = (query: string, engine?: 'openclaw') =>
    preferenceResults(query, prefs, { platform: 'darwin', engine } as HostInfo).map((hit) => hit.name)
  assert.ok(names('Browse themes').includes('Browse themes'))
  assert.ok(names('HQ Themes for Desktop').includes('HQ Themes for Desktop'))
  assert.ok(!names('HQ Themes for Desktop', 'openclaw').includes('HQ Themes for Desktop'))
  assert.ok(!names('Show Task Progress').includes('Show Task Progress'))
  assert.ok(names('Show Task Progress', 'openclaw').includes('Show Task Progress'))
})
