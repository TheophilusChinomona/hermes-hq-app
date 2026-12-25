import { here } from './support/platform'
import { mkdir, realpath, writeFile, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { folderKey } from '../src/shared/folderPreferences'
test.use({ withAgent: true })

async function settings(page: Page, query: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('combobox')
  await search.fill(query)
  await search.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(panel).toBeVisible()
  return panel
}
async function folderPicker(app: ElectronApplication, choose = '') {
  await app.evaluate(({ dialog }, folder) => {
    const state = globalThis as { startIn?: string }
    delete state.startIn
    dialog.showOpenDialog = async (...args: unknown[]) => {
      state.startIn = (args.at(-1) as { defaultPath?: string }).defaultPath
      return { canceled: !folder, filePaths: folder ? [folder] : [] }
    }
  }, choose)
}
const lastPath = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { startIn?: string }).startIn)
const read = (page: Page, key: string) =>
  page.evaluate((field) => JSON.parse(localStorage.getItem('hq.settings') || '{}').appearance?.[field], key)
async function newChat(app: ElectronApplication) {
  await app.evaluate(({ Menu }) => {
    const entry = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.label === 'New Chat Here')
    if (!entry?.enabled) throw Error('New Chat Here unavailable')
    entry.click()
  })
}

test('A saved Files subfolder only suggests a location and cancel never grants access', async ({
  hq: { app, page, dir, resize },
}, info) => {
  await jasper(page)
  await resize(520, 500)
  const project = join(await realpath(dir), 'Studio')
  const sub = join(project, 'Review')
  await mkdir(sub, { recursive: true })
  await writeFile(join(sub, 'proofs.md'), 'Fictional draft')
  await folderPicker(app, project)
  const field = folderKey('files', 'jasper')
  const files = page.locator('.workspace-files')
  const button = (name: string) => files.getByRole('button', { name, exact: true })
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  await button('Browse folder').click()
  await button('Review').click()
  await expect(button('proofs.md')).toBeVisible()
  await button('Use as starting folder').click()
  await expect.poll(() => read(page, field)).toBe(sub)
  await button('Chat files').click()
  await expect(button('Forget folder')).toBeVisible()
  await folderPicker(app)
  await button('Browse folder').click()
  await expect.poll(() => lastPath(app)).toBe(sub)
  await expect(button('Browse folder')).toBeEnabled()
  await expect(button('proofs.md')).toHaveCount(0)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.screenshot({ path: info.outputPath('files-start.png') })
  await button('Forget folder').click()
  await expect.poll(() => read(page, field)).toBeUndefined()
  await expect(button('Forget folder')).toHaveCount(0)
})

test('A per-Bot folder needs local confirmation, takes priority over All Bots and fails closed on removal', async ({
  hq: { page, app, dir, server, resize },
}, info) => {
  await jasper(page)
  const project = join(await realpath(dir), 'Personal')
  const team = join(await realpath(dir), 'Team')
  await mkdir(project)
  await mkdir(team)
  const field = folderKey('project', 'jasper')
  await page.evaluate(
    ({ field, project }) => {
      const p = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      localStorage.setItem(
        'hq.settings',
        JSON.stringify({ ...p, appearance: { ...p.appearance, [field]: project } }),
      )
    },
    { field, project },
  )
  await page.reload()
  await jasper(page)
  await resize(560, 520)
  const panel = await settings(page, 'working directory')
  const button = panel.getByRole('button', { name: 'Default project folder', exact: true })
  await folderPicker(app, team)
  await button.click()
  await expect.poll(() => read(page, folderKey('project', 'default'))).toBe(team)
  await panel.getByLabel('Project folder for').selectOption('jasper')
  await expect(panel.getByText(here('Confirm this folder on this Mac before using it'))).toBeVisible()
  await folderPicker(app)
  await button.click()
  await expect.poll(() => lastPath(app)).toBe(project)
  await expect(button).toBeEnabled()
  expect(
    await page.evaluate(() => window.hq.call('defaultFolder', { action: 'read', profile: 'jasper' })),
  ).toBe('')
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.screenshot({ path: info.outputPath('project-review.png') })
  await folderPicker(app, project)
  await button.click()
  await expect(panel.getByText(here('Confirm this folder on this Mac before using it'))).toHaveCount(0)
  await panel.getByRole('button', { name: 'Close dialog' }).click()
  const composer = page.locator('#composer')
  await composer.fill('Original draft')
  await newChat(app)
  await expect(composer).toHaveValue('')
  await composer.fill('Check the approved folder')
  await composer.press('Enter')
  const chats = () => server.calls.filter((c) => c.method === 'session.create' && c.profile === 'jasper')
  await expect
    .poll(chats)
    .toContainEqual(
      expect.objectContaining({ params: expect.objectContaining({ cwd: project, cwd_explicit: true }) }),
    )
  await expect.poll(() => server.calls.some((c) => c.method === 'prompt.submit')).toBe(true)
  const count = chats().length
  await rmdir(project)
  await newChat(app)
  await expect(composer).toHaveValue('')
  await composer.fill('Keep the new draft')
  await composer.press('Enter')
  await expect(page.getByText(/default project folder changed/i).first()).toBeVisible()
  await page.reload()
  await expect(composer).toHaveValue('Keep the new draft')
  expect(chats()).toHaveLength(count)
  await settings(page, 'working directory')
  await panel.getByLabel('Project folder for').selectOption('jasper')
  await panel.getByRole('button', { name: /Clear default project folder/ }).click()
  await expect.poll(() => read(page, field)).toBeUndefined()
  await panel.getByRole('button', { name: 'Close dialog' }).click()
  await composer.press('Enter')
  await expect
    .poll(chats)
    .toContainEqual(
      expect.objectContaining({ params: expect.objectContaining({ cwd: team, cwd_explicit: true }) }),
    )
})

test('Kanban visibility respects automatic pin order, right click and keyboard pinning', async ({
  hq: { page },
}) => {
  await jasper(page)
  const rail = page.locator('.place-bar')
  const board = rail.getByRole('button', { name: 'Kanban', exact: true })
  const order = () =>
    rail.locator('button').evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')))
  const original = await order()
  const mode = async (value: string, current: string) => {
    const panel = await settings(page, 'Kanban in sidebar')
    const selector = panel.getByLabel('Kanban in sidebar')
    await expect(selector).toHaveValue(current)
    await selector.selectOption(value)
    await panel.getByRole('button', { name: 'Close dialog' }).click()
  }
  await expect(board).toHaveCount(1)
  await mode('off', 'auto')
  await expect(board).toHaveCount(0)
  await mode('auto', 'off')
  await expect.poll(order).toEqual(original)
  await board.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unpin from sidebar' }).click()
  await expect(board).toHaveCount(0)
  await mode('on', 'auto')
  await expect(board).toHaveCount(1)
  await mode('auto', 'on')
  await expect(board).toHaveCount(0)
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Pin to sidebar' }).click()
  await expect(board).toHaveCount(1)
})
test.describe('Legacy gateway', () => {
  test.use({ folderChatSupport: false })
  test('Older gateways never silently start a chat outside the selected folder', async ({
    hq: { app, dir, page, server },
  }) => {
    await jasper(page)
    const panel = await settings(page, 'working directory')
    await folderPicker(app, dir)
    await panel.getByRole('button', { name: 'Default project folder', exact: true }).click()
    await expect.poll(() => read(page, folderKey('project', 'default'))).toBe(dir)
    await panel.getByRole('button', { name: 'Close dialog' }).click()
    const composer = page.locator('#composer')
    await composer.fill('Original draft')
    await newChat(app)
    await expect(composer).toHaveValue('')
    const mark = server.calls.length
    await composer.fill('Review layouts')
    await composer.press('Enter')
    await expect(page.getByText(/doesn’t support working folders/).first()).toBeVisible()
    await page.reload()
    await expect(composer).toHaveValue('Review layouts')
    expect(
      server.calls.slice(mark).filter((c) => c.method === 'session.create' || c.method === 'prompt.submit'),
    ).toHaveLength(0)
  })
})
