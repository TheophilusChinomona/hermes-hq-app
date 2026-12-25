import { readdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { answer, asked } from './support/answer'
import { expect, jasper, test } from './support/fixture'

const more = (page: Page) => page.locator('#workspace-more')
const openMore = (page: Page) => page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
const rail = (page: Page, name: string) =>
  page.locator('.place-bar').getByRole('button', { name, exact: true })

test('a second click on the place on show goes back to the top, then out of an open item', async ({
  hq: { page, resize },
}) => {
  await resize(1100, 520)
  await jasper(page)
  const list = page.locator('#bot-list .side-scroll')
  await list.evaluate((el) => {
    el.scrollTop = 400
  })
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
  await rail(page, 'Chat').click()
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0)
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  // Bot Info is an open item over the chat.
  await page.locator('.bot-button[data-profile="jasper"]').press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Bot Info', exact: true }).press('Enter')
  await expect(page.getByRole('main', { name: 'Bot Info' })).toBeVisible()
  await rail(page, 'Chat').click()
  await expect(page.getByRole('main', { name: 'Bot Info' })).toHaveCount(0)

  await openMore(page)
  await more(page).getByRole('button', { name: 'Tasks', exact: true }).click()
  const tasks = page.getByRole('main', { name: 'Tasks' })
  await expect(tasks).toBeVisible()
  const scroll = tasks.locator('.work-scroll')
  await scroll.evaluate((el) => {
    el.firstElementChild!.setAttribute('style', 'min-height:3000px')
    el.scrollTop = 900
  })
  await openMore(page)
  await more(page).getByRole('button', { name: 'Tasks', exact: true }).click()
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(0)
})

test('choosing the same place asks before it drops an unsaved edit', async ({ hq: { app, page } }) => {
  await jasper(page)
  await answer(app, page, 'agentBoard', {
    board: 'default',
    boards: [{ slug: 'default', name: 'Studio' }],
    tasks: [],
    writable: true,
    instance: 'one',
    assignees: [],
    lanes: [],
  })
  await openMore(page)
  await more(page).getByRole('button', { name: 'Projects', exact: true }).click()
  const projects = page.getByRole('main', { name: 'Projects' })
  await projects
    .getByRole('button', { name: /New project/ })
    .first()
    .click()
  const name = projects.getByRole('textbox').first()
  await name.fill('Spring catalog')
  await openMore(page)
  await more(page).getByRole('button', { name: 'Projects', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Unsaved changes' })
    .getByRole('button', { name: 'Keep editing' })
    .click()
  await expect(name).toHaveValue('Spring catalog')
})

test('pinning says so and Undo puts the old order back; setup pages open here', async ({
  hq: { page },
}, info) => {
  await jasper(page)
  const places = () =>
    page
      .locator('.place-bar [data-place]')
      .evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.place))
  const before = await places()
  await openMore(page)
  await more(page).getByRole('button', { name: 'Unpin Jobs' }).click()
  const toast = page.locator('.pin-undo')
  await expect(toast).toContainText('Jobs removed from the sidebar')
  await expect(rail(page, 'Jobs')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('undo.png'), scale: 'css' })
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(toast).toHaveCount(0)
  await expect.poll(places).toEqual(before)
  await rail(page, 'Jobs').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add from Bots & integrations' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'Webhooks', exact: true }).press('Enter')
  await expect(toast).toContainText('Webhooks pinned to the sidebar')
  // No companion app is running. The pin opens the page in this window.
  await rail(page, 'Webhooks').click()
  const settings = page.locator('dialog.agent-dialog, dialog.settings-dialog')
  await expect(settings).toContainText('Webhooks')
  await page.keyboard.press('Escape')
  await rail(page, 'Webhooks').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unpin from sidebar' }).click()
  await expect(toast).toContainText('Webhooks removed')
  // An older Undo never overwrites a later change.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await rail(page, 'Jobs').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move up' }).click()
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(rail(page, 'Webhooks')).toHaveCount(0)
  await expect(page.locator('.toast')).toContainText('Your pins changed since')
})

test('plugin pages are rows in More with their Bots, can be pinned and open the version now installed', async ({
  hq: { app, page },
}, info) => {
  await jasper(page)
  const wiki = {
    name: 'Wiki_Notes',
    label: 'Memory Wiki',
    description: '',
    entry: 'a.js',
    css: '',
    hasApi: true,
    version: '1',
    revision: 'one',
  }
  const charts = { ...wiki, name: 'charts', label: 'Charts', revision: 'two' }
  await answer(app, page, 'dashboardPages', {
    byProfile: { jasper: { pages: [wiki] }, scout: { pages: [wiki, charts] } },
    rest: { pages: [] },
  })
  // On this Mac only the Bots in use are asked, so Scout's page shows once Scout has been open.
  await page.locator('.bot-button[data-profile="scout"]').click()
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await openMore(page)
  await expect
    .poll(async () =>
      (await asked(app, 'dashboardPages')).some((q) => q.action === 'list' && q.profile === 'scout'),
    )
    .toBe(true)
  await page.keyboard.press('Escape')
  await jasper(page)
  await openMore(page)
  const section = more(page).locator('section', { has: page.getByRole('heading', { name: 'Plugin Pages' }) })
  await expect(section.locator('.place-option')).toHaveCount(2)
  await expect(section.locator('.place-option').nth(0)).toContainText('Charts')
  await expect(section.locator('.place-option').nth(0)).toContainText('Scout')
  await expect(section.locator('.place-option').nth(1)).toContainText('2 Bots')
  await section.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('plugin-pages.png'), scale: 'css' })
  await section.getByRole('button', { name: 'Pin Memory Wiki' }).click()
  await page.keyboard.press('Escape')
  await rail(page, 'Memory Wiki').click()
  await expect
    .poll(async () =>
      (await asked(app, 'dashboardPages'))
        .filter((q) => q.action === 'open')
        .map(({ action, profile, name, revision, dark }) => ({ action, profile, name, revision, dark })),
    )
    .toEqual([{ action: 'open', profile: 'jasper', name: 'Wiki_Notes', revision: 'one', dark: true }])
  await openMore(page)
  await section.getByRole('button', { name: 'Charts', exact: true }).click()
  await expect
    .poll(async () =>
      (await asked(app, 'dashboardPages')).filter((q) => q.action === 'open').map((q) => q.profile),
    )
    .toEqual(['jasper', 'scout'])
  // From search too. The page has a window of its own, so the palette doesn't stay behind.
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' })
  await search.getByRole('combobox').fill('Memory Wiki')
  await search
    .getByRole('option')
    .filter({ hasText: 'Memory Wiki' })
    .filter({ hasText: /Scout, Jasper|Jasper, Scout/ })
    .click()
  await expect(search).toHaveCount(0)
  await expect
    .poll(async () => (await asked(app, 'dashboardPages')).filter((q) => q.action === 'open').length)
    .toBe(3)
})

test('Last page returns after a restart, and build notes show only when a build has one', async ({ hq }) => {
  const { page } = hq
  await jasper(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByLabel('Open at launch').selectOption('last')
  await page.keyboard.press('Escape')
  await rail(page, 'Kanban').click()
  await expect(page.getByRole('main', { name: 'Kanban' })).toBeVisible()
  const { page: next } = await hq.relaunch()
  await expect(next.getByRole('main', { name: 'Kanban' })).toBeVisible()
  await rail(next, 'Chat').click()
  await openMore(next)
  const notes = more(next).getByRole('button', { name: 'What Changed' })
  if (!readdirSync('release-notes').some((name) => name.startsWith('mac-')))
    await expect(notes).toHaveCount(0)
  else {
    await notes.click()
    await expect(next.getByRole('dialog', { name: 'What Changed' })).toContainText('Build ')
  }
})
