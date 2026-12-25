import type { Locator, Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

test.skip(process.platform === 'linux', 'Window tabs belong to the Mac and Windows apps')

const openTabs = (page: Page) => page.getByRole('tablist', { name: 'Open chats' }).getByRole('tab')
const botInList = (page: Page, name: string) => page.locator('.sidebar').getByTitle(name, { exact: true })

async function tabAction(tab: Locator, name: RegExp) {
  await tab.press('Shift+F10')
  await tab.page().getByRole('menuitem', { name }).press('Enter')
}

test('Mac tabs switch Bots and sessions from work and keep drafts when a tab closes', async ({
  hq: { app, page, server, resize },
}) => {
  const title = 'Friday studio review with the design team and print supplier'
  const sid = 'jasper-studio'
  server.threads.set(sid, [...server.threads.get('jasper-main')!])
  server.titles.set(sid, title)
  await resize(1440, 900)
  await jasper(page)
  const bar = page.getByRole('tablist', { name: 'Open chats' })
  const tabs = bar.getByRole('tab')
  const jasperTab = bar.getByRole('tab', { name: 'Jasper', exact: true })
  const atlasTab = bar.getByRole('tab', { name: 'Atlas', exact: true })
  const studio = bar.getByRole('tab', { name: title })
  const resume = page
    .getByRole('group', { name: 'Chat tabs for Jasper' })
    .getByRole('button', { name: title })
  const input = page.locator('#composer')
  await expect(jasperTab).toHaveAttribute('aria-selected', 'true')
  await input.fill('Bring the samples')
  await page.locator('.sidebar').getByTitle('Atlas', { exact: true }).click()
  await expect(atlasTab).toHaveAttribute('aria-selected', 'true')
  await input.fill('Review the release notes')
  await jasperTab.click()
  await expect(input).toHaveValue('Bring the samples')
  await resume.click()
  await expect(studio).toHaveAttribute('aria-selected', 'true')
  await input.fill('Compare the finishes')

  // Cycle the window tabs in their visible order, across Bots as well as sessions.
  await tabs.last().click()
  await input.press('Control+Tab')
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  await input.press('Control+Shift+Tab')
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await page.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true }).click()
  await expect(page.getByRole('main', { name: 'Jobs' })).toBeVisible()
  await atlasTab.press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Review the release notes')
  await studio.click()
  await expect(input).toHaveValue('Compare the finishes')

  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(studio).toBeInViewport({ ratio: 1 })
      const tab = (await studio.boundingBox())!
      const shelf = (await page.locator('.chat-layout').boundingBox())!
      expect(tab.y + tab.height).toBe(shelf.y + 1)
      const track = (await bar.boundingBox())!
      expect(tab.x - track.x).toBeGreaterThanOrEqual(8)
      expect(track.x + track.width - tab.x - tab.width).toBeGreaterThanOrEqual(8)
      await page.mouse.move(4, 4)
      const screenshot = await page.screenshot({
        path: `test-results/window-tabs-${width}-${colorScheme}.png`,
        scale: 'css',
        caret: 'hide',
      })
      // Sample the actual join, including the flared ends outside the tab's hit area.
      const join = await app.evaluate(
        ({ nativeImage }, { png, x, right, top }) => {
          const image = nativeImage.createFromDataURL('data:image/png;base64,' + png)
          const bytes = image.toBitmap()
          const pixel = (i: number, j: number) => bytes.readUInt32LE((j * image.getSize().width + i) * 4)
          const mid = Math.floor((x + right) / 2)
          return {
            page: pixel(mid, top + 2),
            border: pixel(x - 10, top),
            connected: [pixel(mid, top - 5), pixel(mid, top), pixel(x - 2, top), pixel(right + 1, top)],
          }
        },
        {
          png: screenshot.toString('base64'),
          x: Math.round(tab.x),
          right: Math.round(tab.x + tab.width),
          top: shelf.y,
        },
      )
      expect(join.page).not.toBe(join.border)
      expect(join.connected).toEqual(Array(4).fill(join.page))
    }
  }
  await studio.press('Delete')
  await expect(studio).toHaveCount(0)
  await jasperTab.click()
  await expect(input).toHaveValue('Bring the samples')
  await resume.click()
  await expect(studio).toHaveAttribute('aria-selected', 'true')
  await expect(input).toHaveValue('Compare the finishes')
  expect(server.archivedSessions.has(sid)).toBe(false)
  expect(server.threads.has(sid)).toBe(true)
  expect(server.calls.some((call) => call.method === 'prompt.submit')).toBe(false)
})

test('Mac tabs group Bots before sessions and lead with pinned tabs independently of sidebar and session pins', async ({
  hq: { page, server },
}) => {
  const sid = 'jasper-paper'
  server.threads.set(sid, [{ role: 'assistant', text: 'Consider linen.', row_id: 1 }])
  server.titles.set(sid, 'Paper stock')
  await jasper(page)
  const bar = page.getByRole('tablist', { name: 'Open chats' })
  const tabs = bar.getByRole('tab')
  const paper = bar.getByRole('tab', { name: /Paper stock/ })
  await page.locator('.chat-tabs').getByRole('button', { name: 'Paper stock' }).click()
  await expect(paper).toHaveAttribute('aria-selected', 'true')
  const order = await tabs.allTextContents()
  await tabAction(paper, /^Pin tab$/i)
  await expect(tabs).toHaveText(['Paper stock', ...order.slice(0, -1)])
  await expect(paper).toHaveAccessibleDescription(/Pinned/)
  await expect(paper).toBeFocused()
  await botInList(page, 'Atlas').click()
  await expect(bar.getByRole('tab', { name: 'Atlas' })).toHaveAttribute('aria-selected', 'true')
  const grouped = ['Paper stock', ...order.slice(0, -1), 'Atlas']
  await expect(tabs).toHaveText(grouped)
  await paper.dragTo(tabs.last())
  await expect(tabs).toHaveText(grouped)
  await page.reload()
  await expect(tabs).toHaveText(grouped)
  await expect(paper).toHaveAccessibleDescription(/Pinned/)
  await paper.click()
  await expect(page.locator('.chat .chat-name')).toHaveText('Paper stock')
  await tabAction(paper, /^Unpin tab$/i)
  await expect(tabs).toHaveText([...grouped.slice(1), 'Paper stock'])
  await expect(page.locator('.pin-grid .tile')).toHaveCount(2)
  expect(server.pinnedSessions.has(sid)).toBe(false)
})

test('the Mac plus button uses the configured Bot and preserves tab order through the first send', async ({
  hq: { page },
}) => {
  await jasper(page)
  const bar = page.getByRole('tablist', { name: 'Open chats' })
  const tabs = bar.getByRole('tab')
  const jasperTab = bar.getByRole('tab', { name: 'Jasper', exact: true })
  const plus = page.getByRole('button', { name: 'Start chat in a tab' })
  const input = page.locator('#composer')
  await input.fill('Keep the Jasper draft')
  const count = await tabs.count()
  await plus.click()
  await expect(tabs).toHaveCount(count + 1)
  await expect(page.locator('.chat-title')).toContainText('Hermes')
  await input.fill('Send the proof')
  await tabAction(tabs.last(), /^Pin tab$/i)
  const pinned = tabs.first()
  await expect(pinned).toBeFocused()
  await jasperTab.click()
  await expect(input).toHaveValue('Keep the Jasper draft')
  await pinned.click()
  await expect(input).toHaveValue('Send the proof')
  await input.press('Enter')
  await expect(page.locator('.chat .assistant .bubble')).toHaveText('Received Send the proof')
  await expect(pinned).toHaveAttribute('aria-selected', 'true')
  await expect(pinned).toHaveAccessibleDescription(/Pinned/)
  await expect(tabs).toHaveCount(count + 1)
  await tabAction(pinned, /^Unpin tab$/i)
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await plus.click()
  await expect(tabs).toHaveCount(count + 2)
  await expect(input).toHaveValue('')
  await tabAction(tabs.last(), /^Move tab left$/i)
  await expect(tabs.nth(count)).toBeFocused()
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('ArrowRight')
  await expect(tabs.last()).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(tabs).toHaveCount(count + 1)
  await expect(tabs.last()).toBeFocused()
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
})

test('Mac tabs allow reordering and protect unsaved work even from the overflow menu', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  const bar = page.getByRole('tablist', { name: 'Open chats' })
  const tabs = bar.getByRole('tab')
  const sidebar = page.locator('.sidebar')
  for (const bot of ['Atlas', 'Tulip', 'Orbit']) {
    await sidebar.getByTitle(bot, { exact: true }).click()
    await expect(bar.getByRole('tab', { name: bot })).toHaveAttribute('aria-selected', 'true')
  }
  const jasperTab = bar.getByRole('tab', { name: 'Jasper' })
  await jasperTab.dragTo(tabs.last())
  await expect(tabs.last()).toHaveAccessibleName('Jasper')
  await resize(520, 500)
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Projects', exact: true })
    .click()
  await page.locator('.work-page').getByRole('button', { name: 'New project' }).click()
  const name = page.getByLabel('Project name')
  await name.fill('Swatch review')
  const all = page.getByRole('button', { name: /All open tabs/i })
  await all.click()
  await page.getByRole('menuitem', { name: /^Jasper\b/ }).click()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(name).toHaveValue('Swatch review')
  await jasperTab.click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(jasperTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('#composer')).toBeFocused()
})

test('Mac history keeps its place after a cancelled edit and drops forward entries on a new visit', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const back = page.getByRole('button', { name: /^Go back/i })
  const forward = page.getByRole('button', { name: /^Go forward/i })
  const field = page.locator('#composer')
  await field.fill('Jasper notes')
  await botInList(page, 'Atlas').click()
  await field.fill('Atlas notes')
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Projects', exact: true })
    .click()
  const projects = page.getByRole('main', { name: 'Projects' })
  await projects.getByRole('button', { name: 'New project' }).click()
  const projectName = page.getByLabel('Project name')
  await projectName.fill('Keep the sample board')
  await back.press('Enter')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(projectName).toHaveValue('Keep the sample board')
  await expect(forward).toBeDisabled()
  await back.click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(field).toHaveValue('Atlas notes')
  await back.click()
  await expect(field).toHaveValue('Jasper notes')
  await forward.press('Enter')
  await expect(field).toHaveValue('Atlas notes')
  await forward.click()
  await expect(projects).toBeVisible()
  await expect(forward).toBeDisabled()
  await back.click()
  await expect(field).toHaveValue('Atlas notes')
  await botInList(page, 'Tulip').click()
  await expect(page.locator('.chat-title')).toContainText('Tulip')
  await expect(forward).toBeDisabled()
  expect(server.calls.some((call) => call.method === 'prompt.submit')).toBe(false)
})

test('Mac bulk close and closing the final tab leave the Bot list, chats and drafts available', async ({
  hq: { app, page, server },
}) => {
  await jasper(page)
  const tabs = openTabs(page)
  const jasperTab = tabs.filter({ hasText: 'Jasper' })
  const field = page.locator('#composer')
  const empty = page.getByText('Select a Bot', { exact: true })
  await field.fill('Keep this draft for Jasper')
  await botInList(page, 'Atlas').click()
  await field.fill('Keep this draft for Atlas')
  await tabAction(jasperTab, /^Close other tabs$/i)
  await expect(tabs).toHaveText(['Jasper'])
  await expect(field).toHaveValue('Keep this draft for Jasper')
  await botInList(page, 'Atlas').click()
  await expect(field).toHaveValue('Keep this draft for Atlas')
  await botInList(page, 'Tulip').click()
  await expect(tabs).toHaveText(['Jasper', 'Atlas', 'Tulip'])
  await tabAction(tabs.nth(1), /^Close tabs to the right$/i)
  await expect(tabs).toHaveText(['Jasper', 'Atlas'])
  await expect(field).toHaveValue('Keep this draft for Atlas')
  await tabAction(jasperTab, /^Pin tab$/i)
  await tabAction(jasperTab, /^Close all tabs$/i)
  await expect(tabs).toHaveCount(0)
  await expect(empty).toBeVisible()
  await expect(field).toBeHidden()
  await botInList(page, 'Jasper').click()
  await expect(tabs).toHaveText(['Jasper'])
  await expect(jasperTab).not.toHaveAccessibleDescription(/Pinned/)
  await expect(field).toHaveValue('Keep this draft for Jasper')

  // Exercise the real application command so a fall-through to Close Window fails here.
  await app.evaluate(({ Menu }) => {
    const close = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.accelerator === 'CmdOrCtrl+W')
    if (!close?.enabled) throw Error('Missing ⌘W command')
    close.click()
  })
  await expect(empty).toBeVisible()
  await expect(tabs).toHaveCount(0)
  await botInList(page, 'Jasper').click()
  await expect(field).toHaveValue('Keep this draft for Jasper')
  expect(server.threads.has('jasper-main')).toBe(true)
  expect(server.archivedSessions.size).toBe(0)
  expect(server.calls.some((call) => call.method === 'prompt.submit')).toBe(false)
})

test('the empty Mac shelf can reopen Bot Info, Sessions and a message from Search', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  const tabs = openTabs(page)
  const field = page.locator('#composer')
  const info = page.getByRole('main', { name: 'Bot Info' })
  const search = async (query: string) => {
    await page.getByRole('button', { name: 'Search Bots', exact: true }).click()
    const input = page.getByRole('combobox')
    await input.fill(query)
    await input.press('Enter')
  }
  await field.fill('Unsent Jasper draft')
  await tabAction(tabs.filter({ hasText: 'Jasper' }), /^Close all tabs$/i)
  await botInList(page, 'Jasper').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot Info' }).click()
  await expect(info).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('Unsent Jasper draft')
  await tabs.first().press('Delete')
  await search('Sessions')
  await expect(page.getByRole('complementary', { name: 'Sessions', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await search('Bot Info')
  await expect(info).toBeVisible()
  await page.keyboard.press('Escape')
  await tabs.first().press('Delete')
  await search('printed set of the drawings')
  await expect(tabs).toHaveText(['Jasper'])
  await expect(field).toHaveValue('Unsent Jasper draft')
  await resize(520, 500)
  await tabs.first().press('Delete')
  await page.getByRole('button', { name: 'Show Bots', exact: true }).click()
  await botInList(page, 'Jasper').click()
  await expect(field).toHaveValue('Unsent Jasper draft')
})

test('Mac idle tab cleanup respects recent use, the current tab, pins and a running reply', async ({
  hq: { page, server, resize },
}) => {
  await resize(960, 800)
  await jasper(page)
  const tabs = openTabs(page)
  const field = page.locator('#composer')
  await field.fill('hold the reply')
  await field.press('Enter')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received')
  await botInList(page, 'Atlas').click()
  await tabAction(tabs.filter({ hasText: 'Atlas' }), /^Pin tab$/i)
  for (const name of ['Tulip', 'Orbit', 'Cove', 'Sage', 'Toast']) {
    await botInList(page, name).click()
    await expect(tabs.last()).toHaveAccessibleName(name)
  }
  // This width fits six unpinned tabs. Revisiting Tulip makes Orbit the oldest idle one.
  await tabs.filter({ hasText: 'Tulip' }).press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Tulip')
  await botInList(page, 'Frank').click()
  await expect(tabs).toHaveText(['Atlas', 'Jasper', 'Tulip', 'Cove', 'Sage', 'Toast', 'Frank'])
  await page.getByRole('button', { name: /All open tabs/i }).click()
  await page.getByRole('menuitem', { name: /^Close inactive tabs$/i }).click()
  await expect(tabs).toHaveText(['Atlas', 'Jasper', 'Frank'])
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.nth(1)).toHaveAccessibleDescription(/Working/)
  await expect(tabs.first()).toHaveAccessibleDescription(/Pinned/)
  server.complete('jasper', 'The samples are ready.')
  await tabs.nth(1).click()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('The samples are ready.')
})
