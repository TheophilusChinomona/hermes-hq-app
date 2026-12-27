import { macOnly } from './support/platform'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test, { type TestContext } from 'node:test'
import { TileWidgets, widgetTileId } from '../electron/tileWidgets'
import { appLink } from '../src/shared/appLinks'
import { pageTheme } from '../src/shared/pageTheme'
import { widgetKey, widgetTiles, type WidgetTile } from '../src/shared/tileWidgets'
import type { TileBoard } from '../src/shared/tiles'
import type { Bot } from '../src/shared/types'

const tile = (pin: string, page = 'main', shown = true): WidgetTile => ({
  pin,
  name: 'Tile ' + pin,
  bot: 'Otto',
  page,
  pageName: page === 'main' ? 'Main' : 'Work',
  shown,
})
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'hq-widgets-')),
    folder = join(root, 'widgets')
  t.after(() => rm(root, { recursive: true, force: true }))
  let reloads = 0
  const drawn: string[] = []
  const host = {
    folder,
    now: () => 1_800_000_000_000,
    reload: async () => {
      reloads++
    },
    draw: async (
      item: { html?: string },
      _name: string,
      { width, height, dark }: { width: number; height: number; dark: boolean },
    ) => {
      drawn.push([item.html, width, height, dark].join('|'))
      return Buffer.from(drawn.at(-1)!)
    },
  }
  const want = (family: string, tile?: string, extra = {}) =>
    writeFile(
      join(folder, 'wants', family + '.' + (tile ?? 'default') + '.json'),
      JSON.stringify({ tile, family, width: 180, height: 180, at: 1_800_000_000, ...extra }),
    )
  const index = async () => JSON.parse(await readFile(join(folder, 'index.json'), 'utf8'))
  const pictures = async () => (await readdir(join(folder, 'pictures'))).sort()
  return {
    root,
    folder,
    host,
    widgets: new TileWidgets(host),
    want,
    index,
    pictures,
    drawn,
    reloads: () => reloads,
  }
}

test('keys match the iPhone’s, and a widget’s link opens only its own tile', () => {
  assert.equal(widgetKey(''), 'cbf29ce484222325')
  assert.equal(widgetKey('a'), 'af63dc4c8601ec8c')
  const [key, account] = [widgetKey('pin'), widgetKey('studio')]
  assert.deepEqual(appLink(`hermes://widget/tile?id=${key}&account=${account}`), { to: 'tile', key, account })
  assert.deepEqual(appLink('hermes://widget/tile?id=another-device&account=' + account), {
    to: 'page',
    page: 'tiles',
  })
  assert.deepEqual(appLink('hermes://widget/tile?id=../x&account=' + account), { to: 'app' })
})
test('widgets list pages only, Main first, and say which previews are off', () => {
  const pin = (id: string, value: string, page?: string, extra = {}) => ({
    id,
    value,
    page,
    kind: 'file',
    profile: 'otto',
    label: id,
    sessionId: '',
    sessionTitle: '',
    pinnedAt: 1,
    ...extra,
  })
  const board = {
    pages: [
      { id: 'main', name: 'Main' },
      { id: 'work', name: 'Work' },
    ],
    at: 0,
    previewKeys: { a: 'ka', b: 'kb' },
    pins: [
      pin('a', '/Users/me/a.html', 'work'),
      pin('b', '/Users/me/b.tile.json'),
      pin('c', '/Users/me/c.pdf'),
      pin('d', '/Users/me/d.html', 'main', { profile: 'gone' }),
      pin('e', '/Users/me/e.html'),
    ],
  } as unknown as TileBoard
  const rows = widgetTiles(
    board,
    [{ id: 'otto', name: 'Otto' } as Bot],
    ['kb'],
    [JSON.stringify(['otto', '/Users/me/e.html'])],
  )
  assert.deepEqual(
    rows.map((row) => [row.pin, row.page, row.shown]),
    [
      ['b', 'main', true],
      ['a', 'work', false],
    ],
  )
})
test('nothing is drawn until a widget is placed, and then only what it shows', macOnly, async (t) => {
  const { widgets, want, index, pictures, drawn, folder, reloads } = await fixture(t)
  const tiles = [tile('one'), tile('two', 'work'), tile('off', 'work', false)]
  assert.deepEqual(await widgets.run('studio', 'Studio', { action: 'tiles', tiles }), { draw: [] })
  assert.equal((await stat(folder)).mode & 0o777, 0o700)
  assert.equal((await stat(join(folder, 'index.json'))).mode & 0o777, 0o600)
  assert.equal(JSON.stringify(await index()).includes('"pin"'), false)
  assert.deepEqual(
    (await index()).tiles.map((row: { off?: boolean }) => !!row.off),
    [false, false, true],
  )
  await want('small', widgetTileId('studio', 'two'))
  await want('extraLarge', widgetTileId('studio', 'off'))
  await want('large', undefined, { at: 1_700_000_000 })
  await want('medium', undefined, { width: 9000 })
  await writeFile(join(folder, 'wants', 'junk.json'), '{')
  assert.deepEqual((await widgets.run('studio', 'Studio', { action: 'tiles', tiles })).draw?.sort(), [
    'one',
    'two',
  ])
  assert.equal((await readdir(join(folder, 'wants'))).length, 2)
  const before = reloads()
  await widgets.run('studio', 'Studio', { action: 'draw', pin: 'two', item: { html: 'v1' } })
  assert.ok(
    drawn.includes('v1|180|180|false') &&
      drawn.includes('v1|180|180|true') &&
      drawn.includes('v1|364|382|true'),
  )
  assert.equal(reloads(), before + 1)
  assert.equal((await pictures()).length, 6)
  const count = drawn.length
  await widgets.run('studio', 'Studio', { action: 'draw', pin: 'two', item: { html: 'v1' } })
  assert.deepEqual([drawn.length, reloads()], [count, before + 1])
  for (const q of [
    { pin: 'off', item: { html: 'x' } },
    { pin: 'unknown', item: { html: 'x' } },
    { pin: 'one', item: {} },
    { pin: 'one', item: { html: 'x'.repeat(2_000_001) } },
  ])
    await widgets.run('studio', 'Studio', { action: 'draw', ...q })
  assert.equal(drawn.length, count)
  // Its preview was turned off: the picture goes at once.
  await widgets.run('studio', 'Studio', { action: 'tiles', tiles: [tile('one'), tile('two', 'work', false)] })
  assert.deepEqual(await pictures(), [])
})
test('a new theme draws a widget again, and only the side it changes', async (t) => {
  const { widgets, drawn } = await fixture(t)
  const theme = (skin: string, dark: boolean) =>
    pageTheme({ appearance: { 'hqn.theme.skin': skin }, claw: false, dark, contrast: false })
  const draw = async (themes: unknown) => {
    drawn.length = 0
    await widgets.run('studio', 'Studio', {
      action: 'draw',
      pin: 'one',
      item: { html: 'v1', themes } as never,
    })
    return drawn.length
  }
  await widgets.run('studio', 'Studio', { action: 'add', pin: 'one' })
  await widgets.run('studio', 'Studio', { action: 'tiles', tiles: [tile('one')] })
  const plain = [theme('', false), theme('', true)]
  assert.equal(await draw(plain), 6)
  assert.equal(await draw(plain), 0)
  assert.equal(await draw([plain[0], theme('nous', true)]), 3)
  // A look that isn't one of HQ's is left out, never written into a page.
  assert.equal(await draw([plain[0], { ...plain[1], colors: { card: '}</style>' } }]), 6)
})
test('Add to Desktop draws the usual sizes before a widget exists', async (t) => {
  const { widgets, drawn } = await fixture(t)
  await widgets.run('studio', 'Studio', { action: 'add', pin: 'two' })
  assert.ok(
    (
      await widgets.run('studio', 'Studio', { action: 'tiles', tiles: [tile('one'), tile('two')] })
    ).draw?.includes('two'),
  )
  await widgets.run('studio', 'Studio', {
    action: 'draw',
    pin: 'two',
    item: { data: { cards: [] } as never },
  })
  assert.equal(drawn.length, 6)
})
test('each gateway keeps its own tiles, and a removed one leaves nothing', async (t) => {
  const { widgets, want, index, pictures, folder, host } = await fixture(t)
  await widgets.run('', 'Local Hermes', { action: 'tiles', tiles: [tile('one')] })
  await widgets.run('studio', 'Studio', { action: 'tiles', tiles: [tile('one'), tile('two')] })
  assert.deepEqual(
    (await index()).tiles.map((row: { pageName: string; main: boolean }) => [row.pageName, row.main]),
    [
      ['Local Hermes · Main', true],
      ['Studio · Main', false],
      ['Studio · Main', false],
    ],
  )
  await want('small', widgetTileId('studio', 'one'))
  // Another run of the app still knows the gateway whose window is closed.
  const later = new TileWidgets(host)
  await later.run('', 'Local Hermes', { action: 'tiles', tiles: [tile('one')] })
  assert.equal((await index()).tiles.length, 3)
  await later.run('studio', 'Studio', { action: 'draw', pin: 'one', item: { html: 'x' } })
  assert.ok((await pictures()).length)
  let here = true
  host.draw = async () => {
    here = false
    return Buffer.from('late')
  }
  await later.run('studio', 'Studio', { action: 'draw', pin: 'one', item: { html: 'y' } }, () => here)
  for (const name of await pictures())
    assert.notEqual(await readFile(join(folder, 'pictures', name), 'utf8'), 'late')
  await later.forget('studio')
  assert.deepEqual(await pictures(), [])
  assert.equal((await readFile(join(folder, 'accounts.json'), 'utf8')).includes('Studio'), false)
  await later.forget('')
  assert.deepEqual(await index(), { version: 1, state: 'signedOut', tiles: [] })
})
test('a Mac that slept for a week keeps its widgets’ pictures, and a size no longer placed goes', async (t) => {
  const { widgets, want, host, pictures } = await fixture(t)
  let placed: string[] | undefined = ['small']
  const asking = new TileWidgets({ ...host, placed: async () => placed })
  await widgets.run('studio', 'Studio', { action: 'tiles', tiles: [tile('off', 'main', false), tile('one')] })
  await want('small', undefined, { at: 1_799_300_000 })
  await want('large', undefined, { at: 1_799_300_000 })
  assert.deepEqual(
    (
      await asking.run('studio', 'Studio', {
        action: 'tiles',
        tiles: [tile('off', 'main', false), tile('one')],
      })
    ).draw,
    ['one'],
  )
  await asking.run('studio', 'Studio', { action: 'draw', pin: 'one', item: { html: 'x' } })
  assert.ok((await pictures()).some((name) => name.includes('.small.')))
  placed = []
  assert.deepEqual((await asking.run('studio', 'Studio', { action: 'tiles', tiles: [tile('one')] })).draw, [])
  assert.deepEqual(await pictures(), [])
})
test(
  'the widget extension builds, registers its choice of tile and reads what the app wrote',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { widgets, want, root, folder } = await fixture(t)
    const run = promisify(execFile)
    // @ts-expect-error Build scripts are plain JavaScript.
    const { compileWidgets } = await import('../scripts/build-mac-widgets.mjs')
    const extension = join(root, 'HQBotWidgets.appex')
    compileWidgets(extension, { bundleID: 'com.example.hq', productName: 'HQ', version: '1.0' })
    const { stdout } = await run('/usr/bin/plutil', [
      '-extract',
      'NSExtension.NSExtensionPointIdentifier',
      'raw',
      join(extension, 'Contents/Info.plist'),
    ])
    assert.equal(stdout.trim(), 'com.apple.widgetkit-extension')
    await widgets.run('studio', 'Studio', {
      action: 'tiles',
      tiles: [tile('one'), tile('off', 'work', false), tile('two', 'work')],
    })
    await want('small', widgetTileId('studio', 'one'))
    await widgets.run('studio', 'Studio', {
      action: 'tiles',
      tiles: [tile('one'), tile('off', 'work', false), tile('two', 'work')],
    })
    await widgets.run('studio', 'Studio', { action: 'draw', pin: 'one', item: { html: 'x' } })
    const program = join(root, 'WidgetTest')
    await run('/usr/bin/xcrun', [
      'swiftc',
      '-parse-as-library',
      '-module-name',
      'WidgetTest',
      '-target',
      (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx14.0',
      'electron/widgets/WidgetStore.swift',
      'electron/widgets/TileWidget.swift',
      'tests/tile-widgets-native.swift',
      '-o',
      program,
    ])
    const keys = ['one', 'off', 'two'].map((pin) => widgetTileId('studio', pin))
    assert.match((await run(program, [folder, ...keys])).stdout, /Verified the Tile widget/)
    // The app reads back the note the widget left.
    assert.ok(
      (
        await widgets.run('studio', 'Studio', { action: 'tiles', tiles: [tile('one'), tile('two', 'work')] })
      ).draw?.includes('two'),
    )
  },
)
