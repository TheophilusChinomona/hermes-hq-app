import type { Frame, Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { allowSyncedTiles, expect, jasper, test } from './support/fixture'
import { pageTheme } from '../src/shared/pageTheme'

const key = 'hermes-hq-sync.pins'
// A tile as the add-on's kit makes it: the page draws itself, in the colors HQ hands it.
const kit = `<!doctype html><html class="look-soft"><head><title>Orders</title><style>
:root{--page:var(--card,#fefefe);--ink:var(--foreground,#17191e);--tint:var(--accent,#2563eb)}
@media (prefers-color-scheme:dark){:root{--page:var(--card,#1b1e26);--ink:var(--foreground,#f3f4f7)}}
body{margin:0;background:var(--page);color:var(--ink);font:20px system-ui}b{color:var(--tint)}</style></head>
<body><main id="tile"></main><script>
tile.innerHTML='<b>Orders</b><p>48</p><button>Next</button>';let n=48
tile.querySelector('button').onclick=()=>tile.querySelector('p').textContent=++n
</script></body></html>`
const fixed = kit
  .replace('Orders</title>', 'Night</title>')
  .replace(
    '</style>',
    ':root.look-soft{color-scheme:dark;--page:#0b1222;--ink:#eaf0ff;--tint:#62a3ff}</style>',
  )
const plain = '<style>body{padding:12px}</style><h1>Rolls</h1><p>12 left</p>'
const white = '<!doctype html><style>body{background:#fff}</style><h1>Swatches</h1><p>Linen</p>'
const pages = { orders: kit, night: fixed, rolls: plain, swatches: white }

function pinned(dir: string, names = Object.keys(pages)) {
  return {
    v: 1,
    at: 10,
    data: {
      pages: [{ id: 'main', name: 'Main' }],
      pins: names.map((id) => ({
        id,
        title: id[0].toUpperCase() + id.slice(1),
        label: id + '.html',
        kind: 'file',
        value: join(dir, id + '.html'),
        profile: 'jasper',
        pinnedAt: 1,
        sessionTitle: '',
        sessionId: '',
        size: 'small',
        page: 'main',
      })),
    },
  }
}
async function openTiles(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tiles', exact: true })
    .click()
  return page.locator('.tiles-workspace')
}
async function choose(page: Page, theme: string) {
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('navigation').getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
  await panel.getByLabel('App look', { exact: true }).selectOption(theme ? 'skin:' + theme : 'standard')
  await page.keyboard.press('Escape')
}
const rgb = (hex: string) => {
  const parts = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c) : hex.slice(1).match(/../g)!
  return `rgb(${parts.map((c) => parseInt(c, 16)).join(', ')})`
}
const look = (theme: string, dark: boolean) => {
  const { colors } = pageTheme({
    appearance: theme ? { 'hqn.theme.skin': theme } : {},
    claw: false,
    dark,
    contrast: false,
  })
  return [rgb(colors.card), rgb(colors.foreground), rgb(colors.accent)]
}
const colors = (frame: Frame) =>
  frame.evaluate(() => {
    // Between two loads there is nothing to read yet.
    if (!document.querySelector('b')) return []
    const body = getComputedStyle(document.body)
    return [body.backgroundColor, body.color, getComputedStyle(document.querySelector('b')!).color]
  })
const drawn = async (page: Page, title: string) => {
  const element = await page.locator(`iframe[title="${title}"]`).first().elementHandle()
  return (await element!.contentFrame())!
}

test('tiles wear the app’s theme, follow it as it changes, and keep a look of their own', async ({
  hq: { app, page, server, dir },
}, info) => {
  for (const [id, html] of Object.entries(pages)) await writeFile(join(dir, id + '.html'), html)
  server.profiles[0].ui_meta[key] = pinned(dir)
  await allowSyncedTiles(
    app,
    Object.keys(pages).map((id) => join(dir, id + '.html')),
  )
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await jasper(page)
  const tiles = await openTiles(page)
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  await expect(tiles.locator('.tile-face iframe')).toHaveCount(4)
  const grid = (title: string) => async () => colors(await drawn(page, title))
  await expect.poll(grid('Orders')).toEqual(look('', false))
  const night = ['rgb(11, 18, 34)', 'rgb(234, 240, 255)', 'rgb(98, 163, 255)']
  await expect.poll(grid('Night')).toEqual(night)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect.poll(grid('Orders')).toEqual(look('', true))
  // A page that paints itself white keeps dark words. A plain one takes the app's.
  const words = async (title: string) =>
    (await drawn(page, title)).evaluate(() => getComputedStyle(document.querySelector('p')!).color)
  await expect.poll(() => words('Swatches')).toBe('rgb(28, 28, 28)')
  await expect.poll(() => words('Rolls')).toBe(look('', true)[1])
  for (const theme of ['nous', 'midnight', 'ember', 'everforest']) {
    await choose(page, theme)
    await expect.poll(grid('Orders'), theme).toEqual(look(theme, true))
    await expect.poll(grid('Night')).toEqual(night)
    await expect.poll(() => words('Rolls')).toBe(look(theme, true)[1])
    await page.screenshot({ path: info.outputPath(theme + '.png') })
  }

  // An opened tile that is running takes a new look without starting again.
  await tiles.getByRole('button', { name: 'Open Orders' }).click()
  const preview = page.getByRole('dialog', { name: 'Orders' })
  const frame = preview.frameLocator('iframe')
  // A click sent while the frame is still opening can go missing, so count what arrived.
  const counted = async () => Number(await frame.locator('p').innerText())
  await expect(async () => {
    await frame.getByRole('button', { name: 'Next' }).click()
    expect(await counted()).toBeGreaterThan(49)
  }).toPass()
  const count = await counted()
  await expect.poll(grid('Interactive page · Orders')).toEqual(look('everforest', true))
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect.poll(grid('Interactive page · Orders')).toEqual(look('everforest', false))
  expect(await counted()).toBe(count)
  await page.keyboard.press('Escape')

  // The dashboard window shows the same colors.
  await tiles.getByRole('button', { name: 'Page options' }).click()
  const opened = app.waitForEvent('window')
  await page.getByRole('menuitem', { name: 'Open dashboard window' }).click()
  const win = await opened
  await expect(win.locator('iframe')).toHaveCount(4)
  await expect
    .poll(async () =>
      (await drawn(win, 'Rolls')).evaluate(() => getComputedStyle(document.querySelector('p')!).color),
    )
    .toBe(look('everforest', false)[1])
  await expect(win.locator('html')).toHaveCSS(
    '--surface',
    pageTheme({
      appearance: { 'hqn.theme.skin': 'everforest' },
      claw: false,
      dark: false,
      contrast: false,
    }).colors.card,
  )
})

test('an opened report keeps its place when the Mac goes dark, and a tile with Bot controls runs in the theme', async ({
  hq: { app, page, server, dir },
}) => {
  const report = `<style>p{height:200px}</style><h1>Stock</h1><details><summary>Notes</summary><b>Linen</b></details>${'<p>12 left</p>'.repeat(20)}`
  const controls = `<style>body{background:var(--card,#fefefe);color:var(--foreground,#17191e)}</style><b style="color:var(--accent)">Orders</b><button data-hermes-send="Refresh orders">Ask</button><script>document.title='1'</script>`
  await writeFile(join(dir, 'report.html'), report)
  await writeFile(join(dir, 'controls.html'), controls)
  server.profiles[0].ui_meta[key] = pinned(dir, ['report', 'controls'])
  await allowSyncedTiles(
    app,
    ['report', 'controls'].map((id) => join(dir, id + '.html')),
  )
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await jasper(page)
  const tiles = await openTiles(page)
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  await tiles.getByRole('button', { name: 'Open Report' }).click()
  const opened = page.getByRole('dialog', { name: 'Report' }).locator('iframe[title="Report"]')
  const frame = async () => (await (await opened.elementHandle())!.contentFrame())!
  const place = async () =>
    (await frame()).evaluate(() => [
      Math.round(scrollY),
      document.querySelector('details')?.open,
      getComputedStyle(document.body).color,
    ])
  await expect.poll(place).toEqual([0, false, look('', false)[1]])
  await (
    await frame()
  ).evaluate(() => {
    document.querySelector('details')!.open = true
    scrollTo(0, 900)
  })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect.poll(place).toEqual([900, true, look('', true)[1]])
  await page.keyboard.press('Escape')

  await choose(page, 'ember')
  await tiles.getByRole('button', { name: 'Open Controls' }).click()
  await page.getByRole('button', { name: 'Run interactive tile' }).click()
  await expect
    .poll(async () => colors(await drawn(page, 'Interactive page · Controls')))
    .toEqual(look('ember', true))
})

test('a dark theme on a light Mac makes every page dark, and a drawing keeps the look it started in', async ({
  hq: { app, page, server, dir },
}) => {
  const both =
    '<style>body{background:#fff;color:#111}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}</style><p>Both</p>'
  const chart = `<!doctype html><style>body{margin:0;background:var(--card);color:var(--foreground)}</style><canvas></canvas><p></p><script>
    let n=0;document.querySelector('p').textContent=getComputedStyle(document.documentElement).getPropertyValue('--foreground')</script>`
  const bare = `<div>12</div><button>More</button><script>document.querySelector('button').onclick=()=>{}</script>`
  const files = { both, chart, bare }
  for (const [id, html] of Object.entries(files)) await writeFile(join(dir, id + '.html'), html)
  server.profiles[0].ui_meta[key] = pinned(dir, Object.keys(files))
  await allowSyncedTiles(
    app,
    Object.keys(files).map((id) => join(dir, id + '.html')),
  )
  // The Mac's own setting, not the test browser's, which would reach inside the pages.
  await page.emulateMedia({ colorScheme: null, reducedMotion: 'reduce' })
  const mac = (side: 'light' | 'dark') =>
    app.evaluate(({ nativeTheme }, side) => {
      nativeTheme.themeSource = side
    }, side)
  await mac('light')
  await jasper(page)
  await choose(page, 'ember')
  const tiles = await openTiles(page)
  await tiles.getByRole('button', { name: 'Show previews' }).click()
  const ground = async (title: string) =>
    (await drawn(page, title)).evaluate(() => getComputedStyle(document.body).backgroundColor)
  const ember = look('ember', true)
  await expect.poll(() => ground('Both')).toBe('rgb(17, 17, 17)')
  await expect.poll(() => ground('Chart')).toBe(ember[0])

  await tiles.getByRole('button', { name: 'Open Bare' }).click()
  const opened = page.getByRole('dialog', { name: 'Bare' }).locator('iframe')
  await expect(opened).toHaveCSS('background-color', ember[0])
  await page.keyboard.press('Escape')

  await choose(page, '')
  const standard = look('', false)
  await expect.poll(() => ground('Both')).toBe('rgb(255, 255, 255)')
  await tiles.getByRole('button', { name: 'Open Chart' }).click()
  const running = page.getByRole('dialog', { name: 'Chart' }).locator('iframe')
  const words = running.contentFrame().locator('p')
  await expect(words).toHaveText('#1c1c1c')
  await expect(words).toHaveCSS('color', standard[1])
  await mac('dark')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.waitForTimeout(300)
  await expect(words).toHaveCSS('color', standard[1])
  await expect(running.contentFrame().locator('body')).toHaveCSS('background-color', standard[0])
  await expect(running).toHaveCSS('color-scheme', 'light')
  // On the board the same drawing starts again in the new colors.
  await page.keyboard.press('Escape')
  await expect.poll(() => ground('Chart')).toBe(look('', true)[0])
})

test.describe('on the desktop', () => {
  test.skip(process.platform !== 'darwin', 'Requires Mac')
  test.use({ withMacServices: true })
  test('widgets are drawn again in a newly chosen theme', async ({ hq: { app, page, server, dir } }) => {
    for (const [id, html] of Object.entries(pages)) await writeFile(join(dir, id + '.html'), html)
    server.profiles[0].ui_meta[key] = pinned(dir, ['orders', 'rolls'])
    await allowSyncedTiles(
      app,
      ['orders', 'rolls'].map((id) => join(dir, id + '.html')),
    )
    await jasper(page)
    const tiles = await openTiles(page)
    await tiles.getByRole('button', { name: 'Show previews' }).click()
    await page.getByRole('button', { name: /Options for Orders|Orders options/ }).click()
    await page.getByRole('menuitem', { name: 'Add to Desktop…' }).click()
    await page.getByRole('dialog', { name: 'Add to Desktop' }).getByRole('button', { name: 'Done' }).click()
    const folder = join(dir, 'widgets')
    const id = async (title: string) =>
      JSON.parse(await readFile(join(folder, 'index.json'), 'utf8')).tiles.find(
        (row: { name: string }) => row.name === title,
      ).id as string
    // The color in a corner of one picture, read by the app itself.
    const corner = async (title: string, side: 'l' | 'd') => {
      const path = join(folder, 'pictures', `${await id(title)}.small.${side}.jpg`)
      return app.evaluate(({ nativeImage }, path) => {
        const image = nativeImage.createFromPath(path)
        if (image.isEmpty()) return
        const { width } = image.getSize()
        const [b, g, r] = image.crop({ x: width - 12, y: 8, width: 1, height: 1 }).toBitmap()
        return [r, g, b]
      }, path)
    }
    const near = (title: string, side: 'l' | 'd', color: string) => async () => {
      const seen = await corner(title, side)
      const wanted = color.match(/\d+/g)!.map(Number)
      return !!seen && seen.every((value, i) => Math.abs(value - wanted[i]) <= 4)
    }
    await expect.poll(() => id('Rolls').catch(() => ''), { timeout: 20000 }).not.toBe('')
    for (const title of ['Orders', 'Rolls']) {
      await expect.poll(near(title, 'l', look('', false)[0]), { timeout: 30000 }).toBe(true)
      await expect.poll(near(title, 'd', look('', true)[0]), { timeout: 30000 }).toBe(true)
    }
    await choose(page, 'everforest')
    for (const title of ['Orders', 'Rolls']) {
      await expect.poll(near(title, 'l', look('everforest', false)[0]), { timeout: 30000 }).toBe(true)
      await expect.poll(near(title, 'd', look('everforest', true)[0]), { timeout: 30000 }).toBe(true)
    }
  })
})
