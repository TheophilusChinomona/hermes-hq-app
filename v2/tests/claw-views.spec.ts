import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { TestDisplay } from './support/display'

test('Gateway browser watches, focuses and controls only a chosen tab, with a screenshot fallback', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    const base64 = await hq.app.evaluate(({ nativeImage }) =>
      nativeImage
        .createFromBitmap(Buffer.alloc(560 * 295 * 4, Buffer.from([188, 145, 60, 255])), {
          width: 560,
          height: 295,
        })
        .toJPEG(82)
        .toString('base64'),
    )
    const meta = Buffer.from(
      JSON.stringify({ cssWidth: 960, cssHeight: 540, url: 'https://sample.example/proof?code=hidden' }),
    )
    const bytes = Buffer.concat([Buffer.alloc(4), meta, Buffer.from(base64, 'base64')])
    bytes.writeUInt32BE(meta.length)
    let live = true,
      closed = 0
    const tab = { targetId: 'A', url: 'https://sample.example/proof', title: 'Proofing' }
    studio.methods['browser.request'] = ({ path }) => {
      if (path === '/') return { running: true, profile: 'Default' }
      if (path === '/profiles') return { profiles: ['Default', 'Studio'] }
      if (path === '/tabs') return { tabs: [tab] }
      if (path === '/screencast') return live ? { token: 'test-stream' } : {}
      if (path === '/screenshot') return { base64 }
      return { ok: true }
    }
    studio.streams.set('/browser/screencast', (ws, url) => {
      if (url.searchParams.get('token') !== 'test-stream') return ws.close()
      ws.send(JSON.stringify({ type: 'ready' }))
      ws.send(Buffer.from([0, 0, 0, 255, 9]))
      ws.send(bytes)
      ws.once('close', () => closed++)
    })
    const page = await openStudio(hq, studio, true)
    const { open, item, click, apply } = toolbox(page)
    await open('Live workspace')
    await item('Browser').click()
    await apply('Watch tab')
    const view = page.locator('.claw-browser')
    const screen = view.locator('img')
    await expect(view).toContainText('View only')
    await expect(screen).toBeVisible()
    await screen.click()
    const sent = (path: string) =>
      studio.calls
        .filter((c) => c.method === 'browser.request' && c.params.path === path)
        .map((c) => c.params.body)
    expect(sent('/act')).toHaveLength(0)
    expect(sent('/tabs/focus')).toHaveLength(0)
    await page.locator('.claw-navigation').getByRole('button', { name:'Browser' }).click()
    await expect.poll(() => closed).toBe(1)
    await apply('Control tab')
    await expect(screen).toHaveAttribute('tabindex', '0')
    await expect(page.getByLabel('Tab address')).toHaveValue(tab.url)
    await screen.click()
    await screen.press('Enter')
    await expect.poll(() => sent('/act').length).toBe(2)
    expect(sent('/act')[0]).toMatchObject({ kind: 'clickCoords', targetId: 'A' })
    expect(Math.abs(sent('/act')[0].x - 480)).toBeLessThanOrEqual(3)
    expect(Math.abs(sent('/act')[0].y - 270)).toBeLessThanOrEqual(3)
    expect(sent('/act')[1]).toEqual({ kind: 'press', targetId: 'A', key: 'Enter' })
    await screen.press('Shift+Tab')
    await expect(screen).not.toBeFocused()
    await page.getByLabel('Text for browser').fill('print proof')
    await click('Send text')
    await expect
      .poll(() => sent('/act').at(-1))
      .toEqual({ kind: 'insertText', targetId: 'A', text: 'print proof' })
    await page.getByLabel('Tab address').fill('https://sample.example/index')
    await click('Go to address')
    await expect
      .poll(() => sent('/navigate'))
      .toEqual([{ url: 'https://sample.example/index', targetId: 'A' }])
    await view.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('browser.png') })
    await page.locator('.claw-navigation').getByRole('button', { name:'Browser' }).click()
    live = false
    await apply('Watch tab')
    await expect(view).toContainText('Screenshot')
    await click('Refresh image')
    await expect.poll(() => sent('/screenshot').length).toBe(2)
    await expect(screen).toBeVisible()
    await page.locator('.claw-navigation').getByRole('button', { name:'Browser' }).click()
    await expect.poll(() => closed).toBe(2)
  } finally {
    studio.close()
  }
})
test('Gateway desktop negotiates RFB, follows the granted control level and releases on return', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    const display = new TestDisplay()
    let allow = false
    const wsPath = '/desktop/observe?token=once'
    Object.assign(studio.methods, {
      'desktop.observe': () => ({ wsPath, transport: 'rfb', control: allow }),
      'desktop.release': () => ({ ok: true }),
      'computer.status': () => ({ available: true, generation: 2 }),
    })
    studio.streams.set('/desktop/observe', (ws, url) =>
      display.connect(ws, '/api/display/ws?display_ticket=' + url.searchParams.get('token')),
    )
    const page = await openStudio(hq, studio, true)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    const { open, item, click, button } = toolbox(page)
    await open('Live workspace')
    await item('Desktop').click()
    const connect = async () => {
      await click('Connect to desktop')
      await page.getByRole('switch', { name: 'Interactive control' }).click()
      await click('Review changes')
      await click('Connect to desktop')
    }
    const view = page.locator('.claw-desktop')
    const released = () => studio.calls.filter((c) => c.method === 'desktop.release').map((c) => c.params)
    await connect()
    await expect(view).toContainText('View only')
    await view.locator('canvas').click()
    await expect(button('Desktop keyboard')).toHaveCount(0)
    expect(display.pointers).toBe(0)
    await click('Desktop')
    await expect.poll(released).toEqual([{ wsPath }])
    allow = true
    await connect()
    await expect(view).toContainText('You have control')
    await view.locator('canvas').click()
    await expect.poll(() => display.pointers).toBeGreaterThan(0)
    await click('Zoom in')
    await expect(button('Fit screen')).toHaveText('150%')
    await click('Fit screen')
    await view.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('desktop.png') })
    await click('Desktop keyboard')
    await page.getByLabel('Type on computer').fill('A')
    await click('Send keys')
    await expect.poll(() => display.keys.length).toBeGreaterThanOrEqual(2)
    await click('Desktop')
    await expect.poll(released).toEqual([{ wsPath }, { wsPath }])
  } finally {
    studio.close()
  }
})
