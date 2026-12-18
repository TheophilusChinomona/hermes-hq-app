import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { test, expect, isolateTestPointer, jasper, otherChats, Fixture } from './support/fixture'

const mac = process.platform === 'darwin'

function seed(server: Fixture) {
  for (const [id, title] of [
    ['jasper-review', 'Design review'],
    ['jasper-studio', 'Studio availability'],
    ['jasper-samples', 'Brass samples'],
    ['jasper-plans', 'Floor plans'],
    ['atlas-other', 'Atlas only'],
  ]) {
    server.threads.set(id, [{ role: 'assistant', text: 'Ready for Friday.', row_id: 901 }])
    server.titles.set(id, title)
  }
  server.liveSessions.add('jasper-plans')
  server.pinnedSessions.add('jasper-review')
  server.pinnedSessions.add('jasper-samples')
  server.sessionPreviews.set('jasper-review', '[System: private] Ready for **Friday**.')
  server.sessionPreviews.set('jasper-samples', 'Brushed or polished brass?')
}
const drag = async (page: Page, x: number, y: number, toX: number, toY = y) => {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(toX, toY, { steps: 9 })
  await page.mouse.up()
}
test('the right edge opens this Bot’s chats in the Mac inspector or the standalone drawer', async ({
  hq: { app, page, resize, server },
}) => {
  test.slow() // Exercise four drag paths, both native window sizes and an accessibility scan.
  await isolateTestPointer(app, page)
  seed(server)
  await resize(1440, 900)
  await jasper(page)
  const pane = otherChats(page)
  const inspector = page.getByRole('complementary', { name: 'Conversation details' })
  const handle = page.getByRole('button', { name: 'Other chats with Jasper' })
  await page.getByRole('tab', { name: 'Tool calls' }).click()
  await page.locator('#composer').fill('Remember this')
  await drag(page, 1434, 450, 1401, 720)
  await expect(pane).toHaveCount(0)
  await drag(page, 1330, 450, 1100)
  await expect(pane).toHaveCount(0)
  await drag(page, 1434, 450, 740)
  await expect(pane).toBeVisible()
  if (mac) {
    await expect(page.locator('dialog[open], .drawer-backdrop')).toHaveCount(0)
    await expect(inspector.getByRole('tab', { name: 'Sessions' })).toHaveAttribute('aria-selected', 'true')
    await expect(inspector).toHaveCSS('width', '320px')
    const chat = await page.locator('.chat').boundingBox()
    expect(chat!.x + chat!.width).toBe((await inspector.boundingBox())!.x)
    await expect(page.locator('#composer')).toBeEditable()
    await expect(page.locator('.chat')).not.toHaveAttribute('inert')
  } else await expect.poll(() => pane.boundingBox()).toEqual({ x: 0, y: 0, width: 1440, height: 900 })
  const header = mac ? inspector.locator('.info-header') : pane.locator('header')
  await expect(header.locator('.face')).toHaveCSS('width', '24px')
  await expect(pane.locator('.row')).toHaveCount(4)
  await expect(pane).toContainText('Floor plans')
  const pins = pane.locator('.session-preview')
  await expect(pins).toHaveText(['Ready for Friday.', 'Brushed or polished brass?'])
  const [first, second] = await pins.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()))
  expect(second.left).toBe(first.left)
  expect(second.top).toBeGreaterThan(first.bottom)
  await expect(pane).not.toContainText('Atlas only')
  await expect(pane).not.toContainText('Main chat')
  await page.mouse.move(4, 144)
  await page.screenshot({ path: 'test-results/session-drawer-dark.png', scale: 'css' })
  const report = await new AxeBuilder({ page })
    .include(mac ? '.inspector' : '.session-drawer')
    .setLegacyMode()
    .analyze()
  expect(
    report.violations.filter((v) => ['serious', 'critical'].includes(v.impact || '')).map((v) => v.id),
  ).toEqual([])
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  if (mac) await expect(page.locator('#composer')).toBeFocused()
  else await expect(page.getByRole('tab', { name: 'Tool calls' })).toHaveAttribute('aria-selected', 'true')
  await handle.press('Enter')
  await expect(pane.getByRole('searchbox')).toBeFocused()
  await pane.getByRole('searchbox').fill('review')
  await expect(pane.locator('.row')).toHaveCount(1)
  await pane.getByRole('button', { name: /Design review/ }).press('Enter')
  await expect(page.locator('.chat-name')).toHaveText('Design review')
  await expect(page.locator('#composer')).toHaveValue('')
  if (mac) {
    await expect(pane).toBeVisible()
    await expect(page.locator('#composer')).toBeFocused()
    await expect(pane.getByRole('button', { name: /Main chat/ })).toBeVisible()
  }
  await page.locator('#composer').fill('Other draft')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.mouse.move(510, 190)
  await page.mouse.wheel(90, 1)
  await expect(pane.getByRole('button', { name: /Main chat/ })).toBeVisible()
  if (mac) {
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Dismiss details' })).toBeVisible()
    await expect(inspector).toHaveCSS('width', '320px')
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeInViewport()
  } else await expect.poll(() => pane.boundingBox()).toEqual({ x: 0, y: 0, width: 520, height: 500 })
  await page.screenshot({ path: 'test-results/session-drawer-light.png', scale: 'css' })
  await drag(page, 227, 285, 462)
  await expect(pane).toHaveCount(0)
  await handle.click()
  await pane.getByRole('button', { name: /Main chat/ }).click()
  await expect(pane).toBeHidden()
  await expect(page.locator('#composer')).toHaveValue('Remember this')
  await expect(page.locator('.chat-name')).toHaveText('Jasper')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

if (mac)
  test('More opens the Sessions workspace and Escape leaves a running chat alone', async ({
    hq: { page, resize, server },
  }) => {
    seed(server)
    await resize(1440, 900)
    await jasper(page)
    const composer = page.locator('#composer')
    server.send('jasper', 'jasper-main', 'message.start', {}, 'session-check')
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    const inspector = page.getByRole('complementary', { name: 'Conversation details' })
    await inspector.getByRole('button', { name: 'Close details' }).click()
    await page.getByRole('button', { name: 'More', exact: true }).press('Enter')
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Sessions', exact: true })
      .press('Enter')
    await expect(composer).toBeFocused()
    await page.getByRole('button', { name: 'Expand Sessions' }).click()
    const sessions = page.getByRole('main', { name: 'Sessions' })
    await expect(sessions.getByRole('searchbox', { name: 'Search all chats' })).toBeFocused()
    const pinned = sessions.locator('section').filter({ hasText: 'Pinned' })
    const review = pinned.getByRole('button', { name: /Design review/ })
    await expect(review).toContainText('Jasper · Ready for Friday.')
    await expect(review.locator('time')).toBeVisible()
    const rows = sessions.locator('.session-conversation')
    await expect(review.locator('.face')).toHaveCSS('width', '22px')
    await expect(rows.locator('.face')).toHaveCount(await rows.count())
    await expect(sessions.getByText('Main chat', { exact: true })).toHaveCount(0)
    await expect(sessions.getByRole('button', { name: 'Chats', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(inspector).toBeHidden()
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.screenshot({ path: 'test-results/sessions-page-light.png', scale: 'css' })
    await resize(520, 500)
    const list = sessions.locator('.directory-list')
    await rows.last().focus()
    await expect(rows.last()).toBeInViewport({ ratio: 1 })
    const tools = sessions.locator('.sessions-tools')
    expect(await list.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      await tools.evaluate(el => el.getBoundingClientRect().top),
    )
    await expect(tools).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: 'test-results/hq-sessions-compact.png', scale: 'css' })
    await resize(1440, 900)
    for (const visible of [false, true]) {
      await sessions.getByRole('button', { name: 'Sort and group chats' }).click()
      await page.getByRole('menuitem', { name: 'Row detail', exact: true }).press('ArrowRight')
      await page.getByRole('menuitemcheckbox', { name: 'Bot faces', exact: true }).press('Enter')
      await expect(review.locator('.face')).toHaveCount(visible ? 1 : 0)
    }
    await sessions.getByRole('searchbox').fill('review')
    await sessions.getByRole('button', { name: 'Projects', exact: true }).press('Enter')
    await expect(sessions.getByRole('searchbox', { name: 'Search projects' })).toBeVisible()
    await sessions.getByRole('button', { name: 'Chats', exact: true }).press('Enter')
    await expect(sessions.getByRole('searchbox')).toHaveValue('review')
    const pane = otherChats(page)
    await page.keyboard.press('Escape')
    await expect(inspector).toBeHidden()
    await expect(composer).toBeFocused()
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    expect(server.calls.some((c) => c.method === 'session.interrupt')).toBe(false)
    server.send(
      'jasper',
      'jasper-main',
      'message.complete',
      { text: 'Ready.', status: 'completed' },
      'session-check',
    )
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeHidden()
    await composer.fill('Keep my main draft')
    await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
    const separator = page.getByRole('separator', { name: 'Resize details' })
    for (let i = 0; i < 4; i++) await separator.press('ArrowRight')
    await expect(inspector).toHaveCSS('width', '284px')
    await expect(pane.getByText('Design review', { exact: true })).toBeInViewport()
    expect(await inspector.locator('.info-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const mainFace = page.locator('.pin-grid [data-profile="default"] .face')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      const ink = colorScheme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)'
      await expect(mainFace.locator('stop').first()).toHaveCSS('stop-color', ink)
      await page.screenshot({ path: 'test-results/sessions-wide-' + colorScheme + '.png', scale: 'css' })
    }
    await pane.getByRole('button', { name: 'All Bots' }).click()
    await pane.getByRole('searchbox', { name: 'Search all chats' }).fill('review')
    await pane.getByRole('button', { name: /Design review/ }).click()
    await expect(page.locator('.chat-name')).toHaveText('Design review')
    await expect(pane.getByRole('searchbox', { name: 'Search all chats' })).toHaveValue('review')
    await page.locator('.chat-tabs-all').click()
    await expect(pane.getByRole('button', { name: 'Jasper', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(pane.getByRole('searchbox', { name: 'Search sessions' })).toHaveValue('')
    await inspector.getByRole('button', { name: 'New chat', exact: true }).press('Enter')
    await expect(composer).toBeFocused()
    await expect(composer).toHaveValue('')
    await pane.getByRole('button', { name: /Main chat/ }).click()
    await expect(composer).toHaveValue('Keep my main draft')
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Other chats with Jasper' }).press('Enter')
    await expect(inspector).toHaveCSS('width', '284px')
    await expect(pane.getByText('Design review', { exact: true })).toBeInViewport()
    await page.screenshot({ path: 'test-results/sessions-compact-dark.png', scale: 'css' })
    expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
  })

test('touch swipes respect the right edge, vertical scrolling, and cancellation', async ({
  hq: { page, resize, server },
}) => {
  seed(server)
  await jasper(page)
  await resize(520, 500)
  const channel = await page.context().newCDPSession(page)
  await channel.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
  const touch = (type: 'touchStart' | 'touchMove' | 'touchCancel' | 'touchEnd', x = 0, y = 0) =>
    channel.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchStart' || type === 'touchMove' ? [{ x, y }] : [],
    })
  const pane = otherChats(page)
  await touch('touchStart', 510, 150)
  await touch('touchMove', 508, 268)
  await touch('touchEnd')
  await expect(pane).toHaveCount(0)
  await touch('touchStart', 510, 200)
  await touch('touchMove', 390, 201)
  if (mac) await expect(page.locator('dialog[open], .inspector')).toHaveCount(0)
  else await expect(pane).toBeVisible()
  await touch('touchCancel')
  await expect(pane).toHaveCount(0)
  await touch('touchStart', 510, 210)
  await touch('touchMove', 421, 210)
  await touch('touchMove', 245, 211)
  await touch('touchEnd')
  await expect(pane.locator('.row')).toHaveCount(4)
  await touch('touchStart', 215, 296)
  await touch('touchMove', 302, 296)
  await touch('touchMove', 488, 296)
  await touch('touchEnd')
  await expect(pane).toHaveCount(0)
  await expect(page.locator('.chat-name')).toHaveText('Jasper')
  await channel.detach()
})
