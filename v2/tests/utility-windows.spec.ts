import { escapeViewer, openViewer, fitViewer } from './support/viewer'
import { localSource } from '../electron/connection'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, jasper, accountAction } from './support/fixture'
import { hasTasks, taskAction } from './support/tasks'
import type { Page, ElectronApplication } from '@playwright/test'
test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
test.use({ withAgent: true })
async function detach(app: ElectronApplication, page: Page, name: string) {
  const opened = app.waitForEvent('window')
  if (name === 'Tasks') await taskAction(page, 'Open Tasks in a separate window')
  else await page
    .getByRole('button', { name: 'Open ' + name + ' in a separate window', exact: true })
    .press('Enter')
  const child = await opened
  await expect(child.locator('html')).toHaveAttribute('data-utility', name.toLowerCase())
  await expect(child.locator('#composer')).toHaveCount(0)
  return child
}
test('Settings edits stay on the same account without replacing the chat or sharing a second composer', async ({
  hq: { app, page, resize },
}) => {
  await jasper(page)
  await resize(1440, 900)
  await page.locator('#composer').fill('Original conversation')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const child = await detach(app, page, 'Settings')
  const dialog = child.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(dialog.getByLabel('Hermes profile')).toHaveValue('jasper')
  await dialog.getByRole('button', { name: 'Add gateway', exact: true }).click()
  await expect(page.getByLabel('Gateway address')).toBeFocused()
  await expect(child.getByLabel('Gateway address')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog.getByLabel('Hermes profile')).toHaveValue('jasper')
  const win = await app.browserWindow(child)
  await win.evaluate((w) => w.setSize(520, 500))
  await win.dispose()
  for (const colorScheme of ['light', 'dark'] as const) {
    await child.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(child.locator('html')).toHaveAttribute('data-theme', colorScheme)
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await dialog.getByLabel('Show intro at launch').click()
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings') || '{}').skipIntroSplash))
    .toBe(true)
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(dialog.getByLabel('Hermes profile')).toHaveValue('jasper')
  await child.keyboard.down('Escape')
  await expect.poll(() => child.isClosed()).toBe(true)
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Original conversation')
})
test('a separate viewer shows the chosen file while Chat remains interactive', async ({
  hq: { app, page, dir, server, resize },
}) => {
  const path = join(dir, 'report.txt')
  await writeFile(path, 'Fixture report contents')
  const row = server.threads.get('jasper-main')!.at(-1)!
  row.text = row.content = '[report.txt](' + encodeURI(path) + ')'
  await jasper(page)
  await resize(1250, 840)
  await page.locator('.place-bar').getByRole('button', { name: 'Files', exact: true }).click()
  await page
    .locator('.workspace-files')
    .getByRole('button', { name: /report.txt/ })
    .click()
  await expect(page.locator('.file-dialog')).toContainText('Fixture report contents')
  const child = await detach(app, page, 'file')
  await expect(child.locator('.file-dialog')).toContainText('Fixture report contents')
  await page.locator('.place-bar').getByRole('button', { name: 'Chat', exact: true }).click()
  await page.locator('#composer').fill('Another edit')
  await page.locator('.place-bar').getByRole('button', { name: 'Files', exact: true }).click()
  await page
    .locator('.workspace-files')
    .getByRole('button', { name: /report.txt/ })
    .click()
  await page.getByRole('button', { name: 'Open file in a separate window' }).click()
  await expect(page.locator('.file-dialog')).toHaveCount(0)
  expect(app.windows()).toHaveLength(2)
  await page.locator('.place-bar').getByRole('button', { name: 'Chat', exact: true }).click()
  await child.keyboard.down('Escape')
  await expect.poll(() => child.isClosed()).toBe(true)
  await expect(page.locator('#composer')).toHaveValue('Another edit')
})
test.describe('shared tasks', () => {
  test.use({ withTasks: hasTasks ? true : 'sample' })
  test('Tasks detaches into the same local task list and returns the owner to Chat', async ({
    hq: { app, page, resize },
  }) => {
    await resize(1440, 900)
    await jasper(page)
    await page.locator('#composer').fill('Keep draft')
    await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Tasks', exact: true })
      .click()
    const icon = page.locator('.tasks-views [data-hq-tone="indigo"]')
    await expect(icon).toBeVisible()
    const ink = await icon.evaluate((svg) => getComputedStyle(svg).color)
    const child = await detach(app, page, 'Tasks')
    // Match the owner's emulated appearance even when the Mac uses light mode.
    await child.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await expect(child.getByRole('main', { name: 'Tasks' })).toContainText('Print the review drawings', {
      timeout: 20000,
    })
    const picker = child.getByRole('button', { name: /^Task views, / })
    if (await picker.isVisible()) await picker.press('Enter')
    await expect(child.locator(':is(.tasks-views, [role="menu"]) [data-hq-tone="indigo"]')).toHaveCSS('color', ink)
    await expect(page.locator('#composer')).toHaveValue('Keep draft')
    await child.close()
  })
})
test('closing the owner or editor protects unsaved settings on that gateway', async ({
  hq: { app, page, resize },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes schema')
  await resize(1440, 900)
  await jasper(page)
  await accountAction(page, 'Advanced Bot settings')
  const child = await detach(app, page, 'Settings')
  await child.getByRole('searchbox', { name: 'Search all Hermes settings' }).fill('agent.max_turns')
  const turns = child.getByRole('textbox', { name: 'Maximum turns', exact: true })
  await expect(turns).toHaveValue('12', { timeout: 30000 })
  await turns.fill('19')
  await expect(child.getByText('1 unsaved change')).toBeVisible()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0
  })
  for (const target of [child, page]) {
    const win = await app.browserWindow(target)
    await win.evaluate((w) => w.close())
    await win.dispose()
    await expect(turns).toHaveValue('19')
    await expect(page.locator('#composer')).toBeVisible()
  }
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  const win = await app.browserWindow(child)
  await win.evaluate((w) => w.close())
  await expect.poll(() => child.isClosed()).toBe(true)
  await expect(page.locator('#composer')).toBeVisible()
})

test('live viewers can sit beside the draft, refocus and hand back only their own controls', async ({
  hq: { app, page, server },
}, info) => {
  await jasper(page)
  server.display.mode = 'mac'
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  const chat = page.locator('#composer')
  await chat.fill('Keep my draft here.')
  const actions = page.getByRole('button', { name: 'Chat actions', exact: true })
  const open = async (name: string) => {
    await actions.click()
    await page.getByRole('menuitem', { name, exact: true }).press('Enter')
  }
  const screen = await openViewer(app, page, 'screen', () => open('View screen'))
  const take = screen.getByRole('button', { name: 'Take control' })
  await expect(take).toBeEnabled()
  await take.press('Enter')
  await expect.poll(() => server.display.holder).toBe('human')
  const browser = await openViewer(app, page, 'watchBrowser', () => open('Watch browser'))
  await expect(browser.getByRole('dialog', { name: 'Watch Jasper’s browser' })).toBeVisible()
  expect(app.windows()).toHaveLength(3)
  await fitViewer(app, screen, 520, 500)
  await fitViewer(app, browser, 520, 500)
  await browser.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  for (const viewer of [screen, browser]) {
    await expect(viewer.locator('.screen-dialog')).toBeVisible()
    expect(
      await viewer.evaluate(() => {
        const el = document.querySelector('.screen-dialog')!
        return (
          el.clientWidth === innerWidth && el.clientHeight === innerHeight && el.scrollWidth <= innerWidth
        )
      }),
    ).toBe(true)
  }
  await browser.screenshot({ path: info.outputPath('browser-light.png') })
  await screen.screenshot({ path: info.outputPath('screen-dark.png') })
  await chat.fill('Still editing while watching.')
  await open('View screen')
  await expect.poll(() => screen.evaluate(() => document.hasFocus())).toBe(true)
  expect(app.windows()).toHaveLength(3)
  expect(server.display.opened).toBe(1)
  expect(server.display.holder).toBe('human')
  await escapeViewer(browser)
  await expect.poll(() => browser.isClosed()).toBe(true)
  expect(server.display.holder).toBe('human')
  const win = await app.browserWindow(screen)
  try {
    await win.evaluate((w) => w.close())
  } finally {
    await win.dispose()
  }
  await expect.poll(() => server.display.holder).toBe('agent')
  expect(server.calls.filter((c) => c.method === 'display.lease.release')).toHaveLength(1)
  await expect(chat).toHaveValue('Still editing while watching.')
  expect(app.windows()).toHaveLength(1)
  expect(await page.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))).toBe(true)
})

test('replacing a live viewer returns control before opening the next Bot', async ({
  hq: { app, page, server },
}) => {
  await jasper(page)
  server.display.mode = 'mac'
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  const open = () =>
    openViewer(app, page, 'screen', async () => {
      await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'View screen' }).press('Enter')
    })
  const first = await open()
  await expect(first.getByRole('button', { name: 'Take control' })).toBeEnabled()
  await first.getByRole('button', { name: 'Take control' }).press('Enter')
  await expect.poll(() => server.display.holder).toBe('human')
  await page.getByTitle('Atlas', { exact: true }).first().click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  const second = await open()
  await expect.poll(() => first.isClosed()).toBe(true)
  await expect(second.getByRole('dialog', { name: 'Atlas’s computer' })).toBeVisible()
  await expect.poll(() => server.display.holder).toBe('agent')
  await expect(second.getByRole('button', { name: 'Take control' })).toBeEnabled()
  await escapeViewer(second)
  await expect.poll(() => second.isClosed()).toBe(true)
  expect(server.calls.filter((c) => c.method === 'display.lease.release')).toHaveLength(1)
})

test('QA07 same-named file viewers stay on the owning Bot, survive a switch and close with the gateway', async ({
  hq: { app, page, dir, server, resize },
}) => {
  const {mkdir} = await import('node:fs/promises')
  const roots = ['jasper','atlas']
  for (const profile of roots) {
    const folder = join(dir,profile)
    await mkdir(folder, {recursive:true})
    const file = join(folder,'proof.txt')
    await writeFile(file,profile+' private test proof')
    const sid = profile+'-main'
    const link = '[proof.txt](' + encodeURI(file) + ')'
    const message = server.threads.get(sid)?.at(-1)
    if(message) message.text = message.content = link
    else server.threads.set(sid,[{row_id:200, role:'assistant', text:link, content:link}])
  }
  await jasper(page)
  await resize(1280,840)
  const field = page.locator('#composer')
  const place = (name:string) => page.locator('.place-bar').getByRole('button',{name,exact:true})
  const children:Page[] = []
  for(const profile of roots) {
    if(profile==='atlas') {
      await page.getByTitle('Atlas',{exact:true}).first().click()
      await expect(page.locator('.chat-title')).toContainText('Atlas')
    }
    await field.fill(profile+' draft')
    await place('Files').click()
    await page.locator('.workspace-files').getByRole('button',{name:/proof.txt/}).click()
    const file = page.locator('.file-dialog')
    await expect(file).toContainText(profile+' private test proof')
    const child=await detach(app,page,'file')
    children.push(child)
    // A busy Windows PC can take a while to load a new window.
    await expect(child.locator('.file-dialog')).toContainText(profile+' private test proof',{timeout:process.platform==='win32'?25_000:7000})
    await place('Chat').click()
    await expect(field).toHaveValue(profile+' draft')
  }
  expect(app.windows()).toHaveLength(3)
  await page.getByTitle('Jasper',{exact:true}).first().click()
  await expect(field).toHaveValue('jasper draft')
  for(const [index,child] of children.entries()){
    const dialog=child.locator('.file-dialog')
    await expect(dialog).toContainText(roots[index]+' private test proof')
    await expect(dialog).not.toContainText(roots[1-index]+' private test proof')
    await expect(child.locator('#composer')).toHaveCount(0)
  }
  const owner = await app.browserWindow(page)
  try {await owner.evaluate(win=>win.close())}
  finally {await owner.dispose()}
  await expect.poll(()=>children.every(child=>child.isClosed())).toBe(true)
  expect(page.isClosed()).toBe(true)
})
