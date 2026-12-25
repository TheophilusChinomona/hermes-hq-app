import { hasTasks } from './support/tasks'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { taskAction } from './support/tasks'

const portal = {
  id: 'p',
  title: 'Dev site',
  port: 3000,
  listenPort: 51234,
  url: 'http://127.0.0.1:51234/',
  publicUrl: 'http://127.0.0.1:51234/',
  createdAtMs: 1,
}
async function openPortals(page: Page) {
  const tools = toolbox(page)
  await tools.open('Gateway status')
  await tools.view('portals')
  await expect(page.locator('.claw-panel')).toContainText('Dev site')
  return tools
}
// The test Mac can give focus to another app, so each window is told whether it is in front.
async function inFront(app: ElectronApplication, page: Page, on: boolean) {
  const win = await app.browserWindow(page)
  await win.evaluate((w, on) => {
    w.isFocused = () => on
  }, on)
  await win.dispose()
}
const closeChat = (app: ElectronApplication, title: string) =>
  app.evaluate(({ Menu, BrowserWindow }, title) => {
    const target = BrowserWindow.getAllWindows().find((w) => w.getTitle().includes(title))!
    BrowserWindow.getFocusedWindow = () => target
    Menu.getApplicationMenu()!
      .items.flatMap((m) => m.submenu?.items ?? [])
      .find((i) => i.label === 'Close Chat')!
      .click()
  }, title)

test.describe('with an OpenClaw gateway', () => {
  test('an open section refreshes after the gateway reconnects', async ({ hq }) => {
    const studio = await gateway(false)
    try {
      studio.methods['portal.list'] = () => ({ portals: [portal] })
      const page = await openStudio(hq, studio, true)
      const { button, click } = await openPortals(page)
      const signIns = studio.auth.length
      studio.disconnect()
      await expect.poll(() => studio.auth.length, { timeout: 30000 }).toBeGreaterThan(signIns)
      await expect(async () => {
        await expect(button('Refresh OpenClaw view')).toBeEnabled()
        await click('Refresh OpenClaw view')
        await page.waitForTimeout(400)
        await expect(page.locator('.claw-panel [role=alert]')).toHaveCount(0)
      }).toPass({ timeout: 15000 })
      await expect(page.locator('.claw-panel')).toContainText('Dev site')
    } finally {
      studio.close()
    }
  })
  test('Copy works from the separate Settings window', async ({ hq }) => {
    test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
    const studio = await gateway(false)
    try {
      studio.methods['portal.list'] = () => ({ portals: [portal] })
      studio.methods['portal.open'] = () => ({})
      const page = await openStudio(hq, studio, true)
      await openPortals(page)
      const opened = hq.app.waitForEvent('window')
      await page
        .getByRole('button', { name: 'Open Settings in a separate window', exact: true })
        .press('Enter')
      const child = await opened
      const { apply, view } = toolbox(child)
      await inFront(hq.app, child, true)
      await inFront(hq.app, page, false)
      const panel = child.locator('.claw-panel')
      await expect(panel).toBeVisible()
      if (!(await panel.innerText()).includes('Dev site')) await view('portals')
      await expect(panel).toContainText('Dev site')
      await hq.app.evaluate(({ clipboard }) => {
        clipboard.writeText = async (text: string) => {
          Reflect.set(globalThis, 'copied', text)
        }
      })
      await apply('Copy address')
      await expect(panel).toContainText('Public address copied.')
      expect(await hq.app.evaluate(() => Reflect.get(globalThis, 'copied'))).toBe(portal.publicUrl)
    } finally {
      studio.close()
    }
  })
})

test.describe('with separate windows', () => {
  test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
  test.use({ withAgent: true })
  test('Close Chat closes a separate player and leaves the chat window alone', async ({
    hq: { page, app, server, dir },
  }) => {
    const wav = Buffer.alloc(44 + 16000 * 4)
    wav.write('RIFF')
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(8000, 24)
    wav.writeUInt32LE(16000, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(wav.length - 44, 40)
    const path = join(dir, 'Recording.wav')
    await writeFile(path, wav)
    const row = server.threads.get('jasper-main')!.at(-1)!
    row.text = row.content = 'MEDIA: ' + path
    await jasper(page)
    await page.getByRole('button', { name: /Recording.wav/ }).click()
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: 'Open in separate window' }).click()
    const player = await opened
    await expect(player.locator('audio')).toBeVisible()
    await expect(page.locator('.file-dialog')).toHaveCount(0)
    await closeChat(app, 'Recording.wav')
    await expect.poll(() => player.isClosed()).toBe(true)
    expect(page.isClosed()).toBe(false)
    await expect(page.locator('#composer')).toBeVisible()
  })
  test('Save a copy and Share open on the separate file window', async ({ hq: { page, app, server, dir } }) => {
    const path = join(dir, 'report.txt')
    await writeFile(path, 'Fixture report contents')
    const row = server.threads.get('jasper-main')!.at(-1)!
    row.text = row.content = '[report.txt](' + encodeURI(path) + ')'
    await jasper(page)
    await page.locator('.place-bar').getByRole('button', { name: 'Files', exact: true }).click()
    await page.locator('.workspace-files').getByRole('button', { name: /report.txt/ }).click()
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: 'Open file in a separate window', exact: true }).press('Enter')
    const child = await opened
    await expect(child.locator('.file-dialog')).toContainText('Fixture report contents')
    await app.evaluate(({ dialog, ShareMenu }) => {
      dialog.showSaveDialog = (async (win: Electron.BrowserWindow) => {
        Reflect.set(globalThis, 'savedFrom', win.getTitle())
        return { canceled: true, filePath: '' }
      }) as typeof dialog.showSaveDialog
      ShareMenu.prototype.popup = (options) =>
        void Reflect.set(globalThis, 'sharedFrom', options!.window!.getTitle())
    })
    await child.getByRole('button', { name: 'Save a copy' }).click()
    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'savedFrom'))).toContain('report.txt')
    if (process.platform === 'darwin') {
      await child.getByRole('button', { name: /^Share/ }).first().click()
      await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'sharedFrom'))).toContain('report.txt')
    }
    await child.close()
  })
  test('a group named with two spaces can be disbanded by typing the name shown', async ({ hq: { page } }) => {
    await jasper(page)
    await page.getByRole('button', { name: 'Create chat or group' }).click()
    await page.getByRole('menuitem', { name: 'New group chat' }).click()
    await page.getByLabel('Group name').fill('Print  shop')
    const editor = page.locator('.group-editor')
    for (const name of ['Atlas', 'Tulip']) {
      const bot = editor.getByRole('button', { name, exact: true })
      if ((await bot.getAttribute('aria-pressed')) !== 'true') await bot.click()
    }
    await page.getByRole('button', { name: /^Create (app-run )?group$/ }).click()
    await expect(page.locator('.chat-title .chat-name')).toHaveText(/Print/)
    await page.locator('.bot-button[aria-current=page]').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Group info' }).click()
    const info = page.getByRole('dialog', { name: 'Group info' })
    await info.getByText('Disband group…').click()
    const disband = info.getByRole('button', { name: 'Disband group', exact: true })
    await info.locator('#close-group').fill('Print shops')
    await expect(disband).toBeDisabled()
    await info.locator('#close-group').fill('Print shop')
    await disband.click({ timeout: 5000 })
    await expect(page.getByText('Group disbanded')).toBeVisible()
  })
})

test.describe('with Tasks', () => {
  test.use({ withAgent: true, withTasks: true })
  test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')
  test('a chosen bulk action survives selecting another task', async ({ hq: { page } }) => {
    await jasper(page)
    for (const title of ['Bulk one', 'Bulk two'])
      await page.evaluate(
        (title) => window.hq.call('taskCreate', { profile: 'default', fields: { title } }),
        title,
      )
    await page
      .getByRole('navigation', { name: 'Workspace' })
      .getByRole('button', { name: 'More', exact: true })
      .press('Enter')
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Tasks', exact: true })
      .press('Enter')
    const panel = page.getByRole('main', { name: 'Tasks', exact: true })
    await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill('Bulk')
    await taskAction(page, 'Select tasks')
    const action = panel.getByLabel('Bulk action')
    await panel.getByRole('checkbox', { name: 'Select Bulk one' }).check()
    // Deleting asks again when the selection changes.
    await action.selectOption('delete')
    await panel.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(panel.getByRole('button', { name: 'Delete selected tasks' })).toBeVisible()
    await panel.getByRole('checkbox', { name: 'Select Bulk two' }).check()
    await expect(panel.getByRole('button', { name: 'Delete selected tasks' })).toHaveCount(0)
    await panel.getByRole('checkbox', { name: 'Select Bulk two' }).uncheck()
    await expect(action).toHaveValue('delete')
    await expect(panel.getByRole('button', { name: 'Apply', exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Delete selected tasks' })).toHaveCount(0)
    await action.selectOption('move')
    await panel.getByLabel('Move to list').selectOption({ label: 'Design' })
    await panel.getByRole('checkbox', { name: 'Select Bulk two' }).check()
    await panel.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(action).toHaveCount(0)
    const saved = await page.evaluate(
      async () => (await window.hq.call('tasks', { profile: 'default' })).tasks,
    )
    expect(
      saved.filter((t) => t.title.startsWith('Bulk')).map((t) => [t.status, t.section]),
    ).toEqual([
      ['open', 'design'],
      ['open', 'design'],
    ])
  })
})
