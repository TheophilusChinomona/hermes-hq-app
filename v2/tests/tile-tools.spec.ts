import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'

const sync = 'hermes-hq-sync.pins'
type Pin = { value: string; title: string; profile?: string; page?: string; jobId?: string; kind?: string }
function board(server: Fixture, pins: Pin[]) {
  server.profiles[0].ui_meta[sync] = {
    v: 1,
    at: 3,
    data: {
      pins: pins.map(({ value, profile = 'jasper', kind = 'file', ...pin }) => ({
        id: profile + '\u001f' + value,
        profile,
        kind,
        value,
        label: value.split('/').at(-1),
        sessionId: profile + '-main',
        sessionTitle: 'Bot Chat',
        pinnedAt: 1,
        size: 'small',
        ...pin,
      })),
      pages: [
        { id: 'main', name: 'Main' },
        { id: 'plans', name: 'Plans' },
        { id: 'spare', name: 'Spare' },
      ],
    },
  }
  // Files a Bot delivered in its own chat need no separate permission.
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content =
    pins
      .filter((pin) => pin.kind !== 'link')
      .map((pin) => '[' + pin.title + '](' + pin.value + ')')
      .join('\n') || message.text
}
async function tilesPage(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  return page.locator('.tiles-workspace')
}
const asks = (server: Fixture) => server.calls.filter((c) => c.method === 'prompt.submit')

test('tiles filter by Bot, change page and start a tile from the keyboard, and copy their path', async ({
  hq: { page, server, dir },
}) => {
  await writeFile(join(dir, 'a.html'), '<h1>Alpha</h1>')
  await writeFile(join(dir, 'b.html'), '<h1>Beta</h1>')
  board(server, [
    { value: join(dir, 'a.html'), title: 'Alpha' },
    { value: join(dir, 'b.html'), title: 'Beta', profile: 'atlas' },
    { value: 'https://example.com/plan', title: 'Plan link', kind: 'link' },
  ])
  await jasper(page)
  const tiles = await tilesPage(page)
  await expect(tiles.locator('.dashboard-tile')).toHaveCount(3)
  await tiles.getByRole('button', { name: /^Tiles view/ }).click()
  await page.getByRole('menuitem', { name: /^Bots/ }).click()
  await page.getByRole('menuitemradio', { name: 'Atlas' }).click()
  await expect(tiles.locator('.dashboard-tile')).toHaveCount(1)
  await expect(tiles.getByRole('button', { name: /^Tiles view/ })).toContainText('Atlas')
  await tiles.getByRole('button', { name: /^Tiles view/ }).click()
  await page.getByRole('menuitem', { name: /^Bots/ }).click()
  await page.getByRole('menuitemradio', { name: 'All Bots' }).click()
  await expect(tiles.locator('.dashboard-tile')).toHaveCount(3)

  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (v: string) => {
          document.documentElement.dataset.copied = v
        },
      },
    }),
  )
  await tiles.getByRole('button', { name: 'Options for Alpha' }).click()
  await expect(page.getByRole('menuitem', { name: 'Share file…' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Copy path' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', join(dir, 'a.html'))
  await tiles.getByRole('button', { name: 'Options for Plan link' }).click()
  await page.getByRole('menuitem', { name: 'Copy link' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', 'https://example.com/plan')

  await page.keyboard.press('Meta+Alt+Digit3')
  await expect(tiles.locator('[data-tile-page="spare"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(tiles.locator('.library-empty')).toContainText('This page is empty')
  await expect(tiles.getByRole('button', { name: 'Choose from Files' })).toBeVisible()
  await page.keyboard.press('Meta+Alt+KeyT')
  await expect(page.getByRole('dialog', { name: 'Add Tile' })).toBeVisible()
  await page.keyboard.press('Escape')
  await tiles.getByRole('button', { name: 'Choose from Files' }).click()
  await expect(page.getByRole('main', { name: 'Files' })).toBeVisible()
})

test('an opened tile finds words, shows its source, keeps its menu, and other files open in the viewer', async ({
  hq: { page, server, dir },
}, info) => {
  await writeFile(
    join(dir, 'a.html'),
    '<div>\n <section>\n  <h1>Alpha</h1>\n  <p>One lamp</p>\n  <p>Two <b>lamps</b></p>\n </section>\n</div>',
  )
  await writeFile(join(dir, 'notes.md'), '# Shelf notes\n\n**Two** metres')
  board(server, [
    { value: join(dir, 'a.html'), title: 'Alpha' },
    { value: join(dir, 'notes.md'), title: 'Notes' },
  ])
  await jasper(page)
  const tiles = await tilesPage(page)
  await tiles.getByRole('button', { name: /^Open Alpha/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Alpha' })
  const read = async (name: string) => {
    await sheet.getByRole('button', { name: 'Tile actions' }).click()
    await page.getByRole('menuitem', { name }).click()
  }
  await read('Find on page')
  await sheet.getByRole('searchbox', { name: 'Find on page' }).fill('lamp')
  await expect(sheet.getByText('1 / 2')).toBeVisible()
  await sheet.getByRole('button', { name: 'Next match' }).click()
  await expect(sheet.getByText('2 / 2')).toBeVisible()
  await page.screenshot({ path: info.outputPath('opened-tile.png') })
  await sheet.getByRole('button', { name: 'Close find' }).click()
  await read('Show source')
  await expect(sheet.locator('.tile-source')).toContainText('<p>One lamp</p>')
  await read('Find on page')
  await sheet.getByRole('searchbox', { name: 'Find on page' }).fill('<p>')
  await expect(sheet.getByText('1 / 2')).toBeVisible()
  await sheet.getByRole('button', { name: 'Close find' }).click()
  await sheet.getByRole('button', { name: 'Tile actions' }).click()
  for (const name of [
    'Change with Bot',
    'Duplicate with Bot',
    'Versions',
    'Schedule updates',
    'Show in chat',
    'Copy path',
  ])
    await expect(page.getByRole('menuitem', { name })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Change with Bot' }).click()
  const change = page.getByRole('dialog', { name: 'Change with Bot' })
  await expect(change.locator('.tile-changing')).toContainText('Alpha')
  await expect(change.locator('.tile-changing')).toContainText('Jasper')
  await expect(change.locator('.tile-changing iframe').contentFrame().locator('h1')).toBeVisible()
  await page.screenshot({ path: info.outputPath('change-tile.png') })
  await page.keyboard.press('Escape')

  await tiles.getByRole('button', { name: /^Open Notes/ }).click()
  await expect(page.getByRole('heading', { name: 'Shelf notes' })).toBeVisible()
})

test('a running tile asks before it messages its Bot, and its state can become its picture', async ({
  hq: { page, server, dir },
}) => {
  const path = join(dir, 'counter.html')
  await writeFile(
    path,
    '<body><button id="more" onclick="n.textContent=Number(n.textContent)+1">More</button><b id="n">0</b>' +
      '<button data-hermes-send="Restock the lamps">Restock</button><script>window.ready=true</script></body>',
  )
  board(server, [{ value: path, title: 'Counter' }])
  await jasper(page)
  const tiles = await tilesPage(page)
  await tiles.getByRole('button', { name: /^Open Counter/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Counter' })
  await sheet.getByRole('button', { name: 'Run interactive tile' }).click()
  const frame = sheet.locator('.tile-runner iframe').contentFrame()
  await frame.getByRole('button', { name: 'Restock' }).click()
  const confirm = page.getByRole('dialog', { name: 'Send Message to Jasper?' })
  await expect(confirm.locator('blockquote')).toHaveText('Restock the lamps')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  expect(asks(server)).toHaveLength(0)
  await page.waitForTimeout(1100)
  await frame.getByRole('button', { name: 'Restock' }).click()
  await confirm.getByRole('button', { name: 'Send', exact: true }).click()
  await expect.poll(() => asks(server).length).toBe(1)
  expect(asks(server)[0].params.text).toMatch(
    /^Restock the lamps\n\n\(Asked from my Hermes HQ tile “Counter”/,
  )
  expect(asks(server)[0].params.session_id).not.toBe('jasper-main')

  await frame.getByRole('button', { name: 'More' }).click()
  await sheet.getByRole('button', { name: 'Use as preview' }).click()
  await expect(sheet.getByRole('button', { name: 'Remove saved preview' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tiles.locator('.dashboard-tile img.tile-picture')).toBeVisible()
  // A new copy of the page draws itself again.
  await writeFile(path, '<h1>Restocked</h1>')
  await tiles.getByRole('button', { name: 'Refresh tiles' }).click()
  await expect(tiles.locator('.dashboard-tile img.tile-picture')).toHaveCount(0)
})

test('several pages in one reply go to Tiles together after a look', async ({
  hq: { page, server, dir },
}) => {
  const paths = ['one.html', 'two.html'].map((name) => join(dir, name))
  for (const path of paths) await writeFile(path, '<h1>' + path.split('/').at(-1) + '</h1>')
  board(server, [])
  server.threads
    .get('jasper-main')!
    .push(
      { row_id: 601, role: 'user', text: 'Two pages' },
      {
        row_id: 602,
        role: 'assistant',
        text: 'Both are ready.\n\nMEDIA:' + paths[0] + '\nMEDIA:' + paths[1],
      },
    )
  await page.getByTitle('Jasper', { exact: true }).click()
  await page.locator('.chat').getByRole('button', { name: 'Add 2 to Tiles' }).click()
  const review = page.getByRole('dialog', { name: 'Add to Main?' })
  await expect(review).toContainText(paths[0])
  expect(server.profiles[0].ui_meta[sync].data.pins).toHaveLength(0)
  await review.getByRole('button', { name: 'Add 2 to Tiles' }).click()
  await expect
    .poll(() => server.profiles[0].ui_meta[sync].data.pins.map((p: Pin) => p.value).sort())
    .toEqual([...paths].sort())
  await page.locator('.chat').getByRole('button', { name: 'Add 2 to Tiles' }).click()
  await expect(page.locator('.toast')).toContainText('Already pinned to Tiles.')
})
