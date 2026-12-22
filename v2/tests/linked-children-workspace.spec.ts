import type { Page } from '@playwright/test'
import { expect, test } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'
import { services } from './support/services'

async function choose(page: Page, ...names: RegExp[]) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('Add Bots from gateways')
  await input.press('Enter')
  const picker = page.getByRole('dialog', { name: 'Add Bots from gateways' })
  for (const name of names) {
    const toggle = picker.getByRole('switch', { name })
    await toggle.click()
    await expect(toggle).toBeChecked()
  }
  await picker.getByRole('button', { name: 'Done' }).click()
  await expect(picker).toHaveCount(0)
}
async function option(page: Page, name: string, choice: string) {
  await page
    .locator('#bot-list .side-top')
    .getByRole('button', { name: /^New (Bot|chat)$/ })
    .press('Shift+F10')
  await page.getByRole('menuitem', { name, exact: true }).press('ArrowRight')
  await page.getByRole('menuitemradio', { name: choice, exact: true }).press('Enter')
}

test('linked children use the owner for the child and More, including pinned and hidden layouts', async ({
  hq,
}, info) => {
  const { page, server, resize, app } = hq
  const shop = await gateway(false)
  const archive = await gateway(false, true)
  try {
    const remote = await openStudio(hq, shop)
    await page.evaluate(
      (address) =>
        window.hq.call('openClawAdd', {
          address,
          name: 'Archive',
          method: 'token',
          secret: 'fictional-token',
        }),
      archive.address,
    )
    await expect.poll(() => app.windows().length).toBe(3)
    const other = app.windows().find((w) => w !== page && w !== remote)!
    await expect(other.locator('.chat-title')).toContainText('Nova')
    await page.bringToFront()
    await resize(1440, 900)
    await page.locator('#composer').fill('Keep this draft')
    for (const [source, title] of [
      [shop, 'Studio notes'],
      [archive, 'Archive notes'],
    ] as const) {
      source.methods['sessions.list'] = () => ({
        sessions: [
          { key: sid, label: 'Main only' },
          { key: 'agent:main:studio', label: title, pinned: true },
          { key: 'agent:main:older', label: 'Older ' + title },
          { key: 'agent:main:hidden', label: 'Hidden', hidden: true },
          { key: 'agent:main:mismatch', label: 'Wrong Bot', agentId: 'maple' },
          { key: 'agent:main:cron:job', label: 'Scheduled' },
          { key: 'agent:maple:side', label: 'Not pinned' },
        ],
      })
    }
    server.threads.set('default-proof', [])
    server.titles.set('default-proof', 'Local proof')
    server.pinnedSessions.add('default-proof')
    server.threads.set('scout-side', [])
    await choose(page, /Nova.*Print shop/, /Maple.*Print shop/, /Nova.*Archive/)
    const bot = page.getByTitle('Nova · @main · Print shop', { exact: true })
    await bot.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Pin Bot', exact: true }).press('Enter')
    await expect(page.locator('.pin-grid .linked-bot')).toHaveCount(1)
    await expect(page.locator('.bot-children')).toHaveCount(0)
    const history = () =>
      shop.calls.filter((c) => c.method === 'chat.history').map((c) => c.params.sessionKey)
    const before = history()
    await option(page, 'Chats under Bots', 'Pinned only')
    const pins = page.locator('.pin-rows')
    const local = pins.getByRole('group', { name: 'Chats under Hermes', exact: true })
    const linked = pins.getByRole('group', { name: /Chats under Nova.*Print shop/ })
    const regular = page.getByRole('region', { name: 'Linked Bots' })
    await expect(local.getByTitle('Local proof')).toBeVisible()
    await expect(pins.getByRole('group', { name: 'Chats under Scout' })).toHaveCount(0)
    await bot.scrollIntoViewIfNeeded()
    const child = linked.getByTitle('Studio notes', { exact: true })
    await expect(child).toBeVisible()
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: info.outputPath('dark.png'), scale: 'css' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: info.outputPath('pins.png'), scale: 'css' })
    await expect(linked.getByRole('button')).toHaveCount(2)
    await expect(regular.getByTitle('Archive notes', { exact: true })).toBeVisible()
    await expect(regular.locator('.bot-children')).toHaveCount(1)
    await expect(regular).not.toContainText(/Hidden|Wrong Bot|Scheduled|Main only|Studio notes/)
    expect(history()).toEqual(before)
    await linked.getByText('1 more').press('Enter')
    const chat = page.locator('dialog.linked-chat')
    await expect(chat).toContainText('Print shop · @main')
    await expect(chat).toContainText('Older Studio notes')
    await expect(chat).not.toContainText('Archive notes')
    expect(history()).toEqual(before)
    await page.keyboard.press('Escape')
    await child.press('Enter')
    await expect(chat).toContainText('The press arrives on Friday.')
    expect(history().slice(before.length)).toEqual(['agent:main:studio'])
    const draft = chat.getByRole('textbox', { name: 'Message Nova' })
    await draft.fill('Studio draft')
    await page.keyboard.press('Escape')
    await expect(child).toBeFocused()
    await regular.getByTitle('Archive notes', { exact: true }).click()
    await expect(chat).toContainText('Archive · @main')
    await expect(chat).toContainText('This chat is read-only.')
    await expect(chat).not.toContainText('Studio draft')
    await page.keyboard.press('Escape')
    await child.click()
    await expect(draft).toHaveValue('Studio draft')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep this draft')
    await bot.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Chats under Nova', exact: true }).press('ArrowRight')
    await page.getByRole('menuitem', { name: 'Off', exact: true }).press('Enter')
    await expect(linked).toHaveCount(0)
    await expect(regular.getByTitle('Archive notes', { exact: true })).toBeVisible()
    await expect(local).toBeVisible()
    await bot.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Chats under Nova', exact: true }).press('ArrowRight')
    await page.getByRole('menuitem', { name: 'Same as all Bots', exact: true }).press('Enter')
    await expect(child).toBeVisible()
    await option(page, 'Bots in sidebar', 'Pinned Bots only')
    await expect(regular).toHaveCount(0)
    await expect(child).toBeVisible()
    await expect(local).toBeVisible()
    await option(page, 'Bots in sidebar', 'None')
    await expect(page.locator('.bot-children')).toHaveCount(0)
    await page.getByRole('button', { name: 'Show all Bots' }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
    await settings.getByLabel('Interface text', { exact: true }).selectOption('largest')
    await page.keyboard.press('Escape')
    await expect(page.locator('html')).toHaveAttribute('data-ui-scale', 'largest')
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', contrast: 'more' })
    await page.getByRole('button', { name: 'Chat', exact: true }).first().click()
    await linked.evaluate((group) => group.scrollIntoView({ block: 'center' }))
    await child.focus()
    await expect(linked.getByText('1 more')).toBeInViewport({ ratio: 1 })
    expect((await child.boundingBox())!.height).toBeGreaterThanOrEqual(24)
    expect(await linked.ariaSnapshot()).toContain('Studio notes')
    await page.screenshot({ path: info.outputPath('compact.png'), scale: 'css' })
    await child.press('Enter')
    await expect(draft).toHaveValue('Studio draft')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep this draft')
    await resize(1440, 900)
    await expect(child).toBeVisible()
    const sourceWindow = await app.browserWindow(remote)
    await sourceWindow.evaluate((w) => w.close())
    await sourceWindow.dispose()
    await expect(child).toHaveCount(0)
    await expect(bot).toBeVisible()
    await expect(regular.getByTitle('Archive notes', { exact: true })).toBeVisible()
  } finally {
    shop.close()
    archive.close()
  }
})

test('one authenticated Hermes sidebar batch serves both linked profiles, never an unscoped row', async ({
  hq,
}) => {
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await hq.app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await win.dispose()
    const calls = services(
      hq.server,
      ({ path }) =>
        path === '/api/profiles/sessions/sidebar' && {
          recents: {
            sessions: [
              { profile: 'jasper', id: 'same', title: 'Desk', pinned: true },
              { profile: 'default', id: 'same', title: 'Shop', pinned: true },
              { id: 'unknown', title: 'Unowned', pinned: true },
              { profile: 'default', profile_name: 'jasper', id: 'mismatch', title: 'Wrong', pinned: true },
              { profile: 'jasper', id: 'hidden', hidden: true, title: 'Private', pinned: true },
            ],
          },
        },
    )
    await choose(remote, /Jasper.*Local Hermes/, /Hermes.*@default/)
    await option(remote, 'Chats under Bots', 'Pinned only')
    const list = remote.getByRole('region', { name: 'Linked Bots' })
    await expect(list.getByRole('group', { name: /Chats under Jasper/ })).toHaveText('Desk')
    await expect(list.getByRole('group', { name: /Chats under Hermes/ })).toHaveText('Shop')
    await expect(list).not.toContainText(/Unowned|Wrong|Private/)
    const batches = calls.filter((c) => c.path === '/api/profiles/sessions/sidebar')
    expect(batches).toHaveLength(1)
    expect(batches[0].query.get('recents_profile')).toBe('all')
  } finally {
    studio.close()
  }
})
