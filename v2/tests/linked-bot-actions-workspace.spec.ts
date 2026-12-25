import { AxeBuilder } from '@axe-core/playwright'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import type { Locator, Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const linked = (page: Page) => page.getByRole('region', { name: 'Linked Bots' })
const row = (page: Page, title: string) => page.getByTitle(title, { exact: true })
const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit Bot' })
const sequence = (list: Locator) =>
  list.locator('.linked-bot .bot-button').evaluateAll((nodes) => nodes.map((el) => el.getAttribute('title')))
const botInfo = (page: Page) => page.getByRole('main', { name: 'Bot Info' })
const jasperLink = 'Jasper · @jasper · Local Hermes'
const title = 'Add Bots from gateways'
const maple = 'Maple · @maple · Print shop'
const nova = 'Nova · @main · Print shop'
const other = 'Maple · @maple · Archive'
async function add(page: Page, address: string, name = 'Print shop') {
  await page.evaluate(
    ({ address, name }) =>
      window.hq.call('openClawAdd', {
        address,
        name,
        method: 'token',
        secret: 'fictional-token',
        stayInPicker: true,
      }),
    { address, name },
  )
}
async function choose(page: Page, claw: boolean, ...names: RegExp[]) {
  await button(page, claw ? 'Create chat or section' : 'Create chat or group').click()
  await item(page, title).click()
  const dialog = page.getByRole('dialog', { name: title })
  for (const name of names) {
    const toggle = dialog.getByRole('switch', { name })
    await toggle.click()
    await expect(toggle).toBeChecked()
  }
  await button(page, 'Done').click()
  await expect(dialog).toHaveCount(0)
}

// Everything here is changed in place. The Bot's own window has the rest.
const inPlace = (page: Page, name: 'Bot Info' | 'Edit Bot' | 'Edit Face') => page.getByRole('dialog', { name, exact: true })
async function openFull(page: Page) {
  await inPlace(page, 'Bot Info').getByRole('button', { name: /Open Full Bot Info/ }).click()
  await expect(inPlace(page, 'Bot Info')).toHaveCount(0)
}

async function command(page: Page, name: string, action: string) {
  await row(page, name).press('Shift+F10')
  await item(page, action).press('Enter')
}

test('linked Bot menus support keyboard and pointer actions, focus, compact layout and confirmed unlink', async ({
  hq: { page, resize, server },
}, info) => {
  await jasper(page)
  const studio = await gateway(false)
  try {
    await add(page, studio.address)
    await page.locator('#composer').fill('Keep the Jasper draft')
    await choose(page, false, /All Bots from Print shop/)
    await expect(linked(page)).toContainText('Maple')
    const cdp = await page.context().newCDPSession(page)
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      if (width === 520) {
        await button(page, 'Show sidebar').click()
        await page.addStyleTag({
          content: ':root { --type-control: 18px; --type-body: 19px; --type-caption: 16px }',
        })
      }
      for (const scheme of ['dark', 'light']) {
        await cdp.send('Emulation.setEmulatedMedia', {
          features: [
            { name: 'prefers-color-scheme', value: scheme },
            { name: 'prefers-contrast', value: 'more' },
            { name: 'prefers-reduced-transparency', value: 'reduce' },
            { name: 'prefers-reduced-motion', value: 'reduce' },
          ],
        })
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
        await row(page, maple).click({ button: 'right' })
        const menu = page.getByRole('menu')
        await expect(menu).toBeFocused()
        await expect(item(page, 'Move down')).toBeDisabled()
        await expect(item(page, 'Move up')).toBeEnabled()
        await expect(menu).toContainText('Print shop')
        expect(
          await menu.evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight,
          ),
        ).toBe(true)
        await page.screenshot({
          path: info.outputPath('links-' + width + '-' + scheme + '.png'),
          scale: 'css',
        })
        if (width === 520 && scheme === 'light') {
          const { violations } = await new AxeBuilder({ page })
            .include('.menu')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .setLegacyMode()
            .analyze()
          expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
        }
        await page.keyboard.press('Escape')
        await expect(row(page, maple)).toBeFocused()
      }
    }
    await cdp.detach()
    await row(page, maple).press('Tab')
    const actions = button(page, 'Actions for @maple · Print shop')
    await expect(actions).toHaveAccessibleDescription('Maple')
    await expect(actions).toBeFocused()
    await actions.press('Enter')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: /^Edit Bot/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(actions).toBeFocused()
    await actions.click()
    await item(page, 'Unlink Bot').click()
    const dialog = page.getByRole('dialog', { name: 'Unlink Bot' })
    await expect(button(page, 'Cancel')).toBeFocused()
    await expect(dialog).toContainText('All Bots from Print shop stays on')
    await dialog.screenshot({ path: info.outputPath('unlink.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(row(page, maple)).toBeFocused()
    await command(page, maple, 'Unlink Bot')
    await button(page, 'Unlink Bot').click()
    await expect(row(page, maple)).toHaveCount(0)
    await expect(row(page, nova)).toBeFocused()
    await button(page, 'Manage linked Bots').click()
    await expect(page.getByRole('switch', { name: /All Bots from/ })).toBeChecked()
    await expect(page.getByRole('switch', { name: /Nova/ })).toBeChecked()
    await expect(page.getByRole('switch', { name: /Maple/ })).not.toBeChecked()
    await button(page, 'Done').click()
    await command(page, nova, 'Unlink Bot')
    await button(page, 'Unlink Bot').click()
    await expect(linked(page)).toHaveCount(0)
    await resize(1440, 900)
    await expect(page.locator('#composer')).toHaveValue('Keep the Jasper draft')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    expect(server.calls.some((c) => c.method === 'profiles.configure')).toBe(false)
    expect(studio.calls.some((c) => ['agents.update', 'agents.delete', 'chat.send'].includes(c.method))).toBe(
      false,
    )
  } finally {
    studio.close()
  }
})

test('two sources with matching handles have independent durable pins, drag order, chat, search and drafts', async ({
  hq,
}) => {
  const { page } = hq
  await jasper(page)
  const studio = await gateway(false)
  const archive = await gateway(false)
  try {
    await add(page, studio.address)
    await add(page, archive.address, 'Archive')
    await page.locator('#composer').fill('Keep my draft')
    await choose(page, false, /All Bots from Print shop/, /Maple.*Archive/)
    const group = linked(page)
    await expect.poll(() => sequence(group)).toEqual([other, nova, maple])
    await row(page, maple).dragTo(row(page, other))
    await expect.poll(() => sequence(group)).toEqual([maple, other, nova])
    await command(page, maple, 'Move down')
    await expect.poll(() => sequence(group)).toEqual([other, maple, nova])
    await command(page, maple, 'Move up')
    await expect.poll(() => sequence(group)).toEqual([maple, other, nova])
    await command(page, maple, 'Pin Bot')
    const pins = page.locator('.pin-grid')
    await expect(pins.getByTitle(maple)).toBeFocused()
    await expect.poll(() => sequence(group)).toEqual([other, nova])
    await command(page, other, 'Pin Bot')
    await expect.poll(() => sequence(pins)).toEqual([maple, other])
    await row(page, maple).dragTo(row(page, other))
    await expect.poll(() => sequence(pins)).toEqual([other, maple])
    await command(page, maple, 'Move up')
    await expect.poll(() => sequence(pins)).toEqual([maple, other])
    await expect(pins.getByTitle(maple)).toBeFocused()
    await page.screenshot({ path: test.info().outputPath('pinned.png'), scale: 'css' })
    await row(page, maple).click()
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    await expect(chat).toContainText('Print shop')
    await chat.getByRole('textbox').fill('A separate draft')
    await page.keyboard.press('Escape')
    await button(page, 'Search').click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Maple Archive')
    await search.press('Enter')
    await expect(chat).toContainText('Archive')
    await expect(chat.getByRole('textbox')).toHaveValue('')
    await page.keyboard.press('Escape')
    await row(page, maple).click()
    await expect(chat.getByRole('textbox')).toHaveValue('A separate draft')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep my draft')
    const preferences = await page.evaluate(() => localStorage.getItem('hq.settings'))
    expect(preferences).not.toMatch(/maple|Print shop|Archive/)
    await command(page, other, 'Unpin Bot')
    await expect.poll(() => sequence(group)).toEqual([other, nova])
    await row(page, other).dragTo(row(page, nova))
    await expect.poll(() => sequence(group)).toEqual([nova, other])
    const restored = await hq.relaunch()
    await expect.poll(() => sequence(restored.page.locator('.pin-grid'))).toEqual([maple])
    await expect.poll(() => sequence(linked(restored.page))).toEqual([nova, other])
    await expect(restored.page.locator('#composer')).toHaveValue('Keep my draft')
    await command(restored.page, maple, 'Unlink Bot')
    await button(restored.page, 'Unlink Bot').click()
    await expect(row(restored.page, maple)).toHaveCount(0)
    await expect(row(restored.page, other)).toBeVisible()
    expect(hq.server.calls.some((c) => c.method === 'profiles.configure')).toBe(false)
  } finally {
    studio.close()
    archive.close()
  }
})

test('Edit Bot hands off to the source editor in both directions without navigating either chat', async ({
  hq,
}) => {
  const { page, app, server } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await win.dispose()
    await remote.locator('#composer').fill('Source draft')
    await choose(remote, true, /Jasper.*Local Hermes/)
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await page.locator('.bot-button[data-profile="default"]').click()
    await page.locator('#composer').fill('Destination draft')
    await choose(page, false, /Maple.*Print shop/)
    await command(page, maple, 'Pin Bot')
    await expect(page.locator('.pin-grid').getByTitle(maple)).toBeVisible()
    await expect(remote.locator('.pin-grid').getByTitle('Maple')).toHaveCount(0)
    await row(page, maple).click({ button: 'right' })
    await page.getByRole('menuitem', { name: /Bot Info.*Print shop/ }).click()
    await openFull(page)
    await button(remote, 'Edit Bot').click()
    const name = editor(remote).getByRole('textbox', { name: 'Bot name' })
    await expect(name).toHaveValue('Maple')
    // A chat-only connection may edit its private description, never gateway identity.
    await expect(name).toBeDisabled()
    await expect(editor(remote)).toContainText('requires management access')
    await editor(remote).getByLabel('Description').fill('Private shop description')
    await editor(remote).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor(remote)).toHaveCount(0)
    await button(remote, 'Close Bot Info').click()
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(remote.locator('#composer')).toHaveValue('Source draft')
    await expect(remote.locator('.pin-grid').getByTitle('Maple')).toHaveCount(0)
    expect(studio.calls.some((c) => c.method === 'agents.update')).toBe(false)
    await row(remote, jasperLink).press('Shift+F10')
    await item(remote, 'Change Face').press('Enter')
    await inPlace(remote, 'Edit Face').getByRole('button', { name: 'Choose a photo…' }).click()
    await expect(editor(page).getByLabel('Bot name')).toHaveValue('Jasper')
    await editor(page).getByLabel('Bot name').fill('Jasper Studio')
    await editor(page).getByLabel('Description').fill('Private Hermes description')
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor(page)).toHaveCount(0)
    await expect(page.locator('.chat-title')).toContainText('Hermes')
    await expect(page.locator('#composer')).toHaveValue('Destination draft')
    expect(server.calls.filter((c) => c.method === 'profiles.configure').map((c) => c.params.name)).toEqual([
      'jasper',
    ])
    await expect(page.locator('.pin-grid').getByTitle(maple)).toBeVisible()
    await page.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    const shopLinks = await page.evaluate(() => window.hq.call('linkedBots', {}))
    expect(JSON.stringify(shopLinks)).not.toContain('Private shop')
    await expect
      .poll(() => remote.evaluate(() => window.hq.call('linkedBots', {})))
      .toMatchObject({ sources: [{ bots: [{ profile: 'jasper', name: 'Jasper Studio' }] }] })
    const hermesLinks = await remote.evaluate(() => window.hq.call('linkedBots', {}))
    expect(JSON.stringify(hermesLinks)).not.toContain('Private Hermes')
    await expect(remote.locator('#composer')).toHaveValue('Source draft')
  } finally {
    studio.close()
  }
})

test('linked pins move around ordinary pins in both layouts, can lead the primary, have no limit, and obey filters', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const studio = await gateway(false)
  try {
    const roster = structuredClone(server.profiles)
    studio.methods['agents.list'] = () => ({
      defaultId: 'main',
      mainKey: 'main',
      agents: ['main', 'maple', 'fig', 'ash', 'oak'].map((id) => ({ id, name: id.toUpperCase() })),
    })
    await add(page, studio.address)
    await choose(page, false, /All Bots from Print shop/)
    const option = async (name: string, choice: string) => {
      await button(page, 'New Bot').press('Shift+F10')
      await item(page, name).press('ArrowRight')
      await page.getByRole('menuitemradio', { name: choice, exact: true }).press('Enter')
    }
    const name = (id: string) => id.toUpperCase() + ' · @' + id + ' · Print shop'
    const pinNames = () =>
      page
        .locator('.pin-grid .bot-button,.pin-rows .bot-button')
        .evaluateAll((rows) => rows.map((r) => r.getAttribute('title')))
    await command(page, name('maple'), 'Pin Bot')
    await command(page, name('maple'), 'Move up')
    await expect.poll(pinNames).toEqual(['Hermes', name('maple'), 'Scout'])
    await command(page, name('maple'), 'Move up')
    await expect.poll(pinNames).toEqual([name('maple'), 'Hermes', 'Scout'])
    await row(page, name('maple')).press('Shift+F10')
    await expect(item(page, 'Move up')).toBeDisabled()
    await page.keyboard.press('Escape')
    await row(page, name('maple')).dragTo(row(page, 'Scout'))
    await expect.poll(pinNames).toEqual(['Hermes', 'Scout', name('maple')])
    await row(page, name('maple')).dragTo(row(page, 'Jasper'))
    await expect.poll(pinNames).toEqual(['Hermes', 'Scout'])
    const start = row(page, name('maple'))
    const finish = row(page, 'Scout')
    // Begin dragging before the destination scrolls into view.
    await start.hover()
    await page.mouse.down()
    const from = (await start.boundingBox())!
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 })
    await finish.scrollIntoViewIfNeeded()
    const to = (await finish.boundingBox())!
    await page.mouse.move(to.x + 30, to.y + 30, { steps: 6 })
    await page.mouse.up()
    await expect.poll(pinNames).toEqual(['Hermes', name('maple'), 'Scout'])
    await option('Chats under Bots', 'Pinned only')
    await expect(page.locator('.pin-rows').getByTitle(name('maple'))).toBeVisible()
    for (const id of ['main', 'fig', 'ash', 'oak']) await command(page, name(id), 'Pin Bot')
    await expect(page.locator('.pin-rows .bot-button')).toHaveCount(7)
    await expect(page.locator('.pin-rows').getByTitle(name('oak'))).toBeVisible()
    await option('Bots in sidebar', 'Pinned Bots only')
    await expect(row(page, name('maple'))).toBeVisible()
    await expect(row(page, name('oak'))).toBeVisible()
    await option('Bots in sidebar', 'None')
    await expect(row(page, name('maple'))).toHaveCount(0)
    await button(page, 'Show all Bots').click()
    await expect(row(page, name('maple'))).toBeVisible()
    expect(server.profiles).toEqual(roster)
  } finally {
    studio.close()
  }
})

test('a closed source opens only for a verified link and an existing editor is never replaced', async ({
  hq: { page, app },
}) => {
  await jasper(page)
  const studio = await gateway(false)
  try {
    await add(page, studio.address)
    await choose(page, false, /Maple.*Print shop/)
    const {
      sources: [{ id }],
    } = await page.evaluate(() => window.hq.call('linkedBots', {}))
    const open = (id: string, profile: string) =>
      page.evaluate((edit) => window.hq.call('linkedBots', { edit }), { id, profile })
    const info = (id: string, profile: string) =>
      page.evaluate((info) => window.hq.call('linkedBots', { info }), { id, profile })
    await expect(info(id, 'main')).rejects.toThrow(/link changed/)
    await expect(info('', 'jasper')).rejects.toThrow(/link changed/)
    await expect(open(id, 'main')).rejects.toThrow(/link changed/)
    await expect(open('', 'jasper')).rejects.toThrow(/link changed/)
    expect(app.windows()).toHaveLength(1)
    await open(id, 'maple')
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((p) => p !== page)!
    const name = editor(remote).getByLabel('Bot name')
    await expect(name).toHaveValue('Maple')
    await expect(name).toBeDisabled()
    const description = editor(remote).getByLabel('Description')
    await description.fill('Pending appearance')
    await info(id, 'maple')
    await expect(remote.getByText('Finish the open action in this window first.')).toHaveCount(1)
    await open(id, 'maple')
    await expect(name).toHaveValue('Maple')
    await expect(description).toHaveValue('Pending appearance')
    await button(remote, 'Cancel').click()
    await expect(remote.getByTitle('Maple', { exact: true })).toHaveCount(1)
    await command(page, maple, 'Unlink Bot')
    await button(page, 'Unlink Bot').click()
    await expect(row(page, maple)).toHaveCount(0)
    await expect(open(id, 'maple')).rejects.toThrow(/link changed/)
    await expect(info(id, 'maple')).rejects.toThrow(/link changed/)
    await expect(botInfo(remote)).toHaveCount(0)
    await expect(editor(remote)).toHaveCount(0)
    expect(studio.calls.some((c) => c.method === 'agents.update')).toBe(false)
  } finally {
    studio.close()
  }
})

test('read-only Hermes keeps its edit restrictions when opened from OpenClaw, with placement local to the destination', async ({
  hq,
}) => {
  const { page, app, server } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await win.dispose()
    await choose(remote, true, /Jasper.*Local Hermes/)
    await page.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await page.reload()
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    const name = 'Jasper · @jasper · Local Hermes'
    await command(remote, name, 'Pin Bot')
    await expect(remote.locator('.pin-grid').getByTitle(name)).toBeVisible()
    await row(remote, name).press('Shift+F10')
    await remote.getByRole('menuitem', { name: /Edit Bot.*Local Hermes/ }).click()
    const refused = inPlace(remote, 'Edit Bot')
    await expect(refused).toContainText('requires management access')
    await expect(refused.getByRole('textbox')).toHaveCount(0)
    await expect(refused.getByRole('button', { name: 'Change Face' })).toHaveCount(0)
    await button(remote, 'Done').click()
    await expect(remote.evaluate(() => window.hq.call('linkedProfile', { id: '', profile: 'jasper', action: 'save',
      opened: { name: 'Jasper', description: '', emoji: '' }, changes: { name: 'No' } }))).rejects.toThrow(/management access|Read-only/)
    await row(remote, name).press('Shift+F10')
    await remote.getByRole('menuitem', { name: /Bot Info.*Local Hermes/ }).press('Enter')
    await expect(inPlace(remote, 'Bot Info')).toContainText('Read-only on this gateway')
    await openFull(remote)
    const profile = botInfo(page)
    await expect(profile.getByRole('button', { name: /Default model/ })).toBeDisabled()
    await expect(profile.getByRole('button', { name: /Rename Bot/ })).toBeDisabled()
    await expect(profile.getByRole('button', { name: 'Pin Bot' })).toBeDisabled()
    await profile.getByRole('tab', { name: 'Instructions' }).click()
    await expect(profile.getByRole('textbox', { name: 'Bot instructions' })).not.toBeEditable()
    await button(page, 'Close Bot Info').click()
    await expect(page.locator('.pin-grid').getByTitle('Jasper')).toHaveCount(0)
    expect(server.calls.some((c) => c.method === 'profiles.configure')).toBe(false)
  } finally {
    studio.close()
  }
})

async function searchAction(page: Page, query: string, name: string) {
  await button(page, 'Search').click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill(query)
  await expect(page.getByRole('option').first()).toContainText(name)
  await search.press('Enter')
  await expect(search).toHaveCount(0)
}

test('linked face changes reach open headers, pins and search in both directions without importing photos', async ({
  hq,
}, info) => {
  const { page, server, app, resize } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await remote.locator('#composer').fill('Nova’s source text')
    await choose(remote, true, /Jasper.*Local Hermes/)
    await command(remote, jasperLink, 'Pin Bot')
    await page.bringToFront()
    await page.locator('.bot-button[data-profile="default"]').click()
    await page.locator('#composer').fill('Hermes source text')
    await choose(page, false, /Maple.*Print shop/)
    await command(page, maple, 'Pin Bot')
    await win.evaluate((w) => w.setSize(520, 500))
    await win.dispose()
    await row(page, maple).press('Enter')
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    await chat.getByRole('textbox').fill('Linked Maple text')
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    const edit = chat.getByRole('button', { name: 'Edit Bot' })
    await expect(edit).toHaveAccessibleDescription('Print shop')
    await edit.press('Enter')
    // A chat-only connection still draws the face, which is private to this Mac.
    await expect(inPlace(page, 'Edit Bot')).toContainText('requires management access')
    await inPlace(page, 'Edit Bot').getByRole('button', { name: 'Change Face' }).press('Enter')
    const drawn = inPlace(page, 'Edit Face')
    const theme = drawn.getByRole('group', { name: 'Face theme' })
    await expect(theme.getByRole('button', { name: 'HQ', exact: true })).toBeInViewport()
    await theme.getByRole('button', { name: 'Robot' }).press('Enter')
    await expect(drawn.locator('.face-preview .face')).toHaveAttribute('data-theme', 'robot')
    await expect(drawn.locator('.face-preview')).toBeInViewport()
    await expect(drawn.getByRole('button', { name: 'Save', exact: true })).toBeInViewport()
    await drawn.screenshot({ path: info.outputPath('linked-editor-light.png'), scale: 'css' })
    await drawn.getByRole('button', { name: 'Save', exact: true }).press('Enter')
    await expect(drawn).toHaveCount(0)
    await button(page, 'Done').click()
    const sheet = editor(remote)
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(remote.locator('#composer')).toHaveValue('Nova’s source text')
    await page.bringToFront()
    await expect(chat.locator('.chat-title .face')).toHaveAttribute('data-theme', 'robot')
    await expect(chat.getByRole('textbox')).toHaveValue('Linked Maple text')
    const { violations } = await new AxeBuilder({ page })
      .include('.linked-chat .chat-header')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .setLegacyMode()
      .analyze()
    expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
    await chat.screenshot({ path: info.outputPath('linked-face-light.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await resize(1440, 900)
    await expect(row(page, maple).locator('.face')).toHaveAttribute('data-theme', 'robot')
    await searchAction(page, 'edit face Maple Print shop', 'Edit Bot · Maple')
    await inPlace(page, 'Edit Bot').getByRole('button', { name: 'Change Face' }).click()
    await expect(drawn.locator('.face-preview .face')).toHaveAttribute('data-theme', 'robot')
    await drawn.getByRole('button', { name: 'Choose a photo…' }).click()
    await expect(sheet.locator('.face-preview .face')).toHaveAttribute('data-theme', 'robot')
    const photo = await remote.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    await sheet.locator('input[type=file]').setInputFiles({
      name: 'source-only.png',
      mimeType: 'image/png',
      buffer: Buffer.from(photo, 'base64'),
    })
    await expect(sheet.getByRole('button',{name:'Upload a Bot photo'})).toBeDisabled()
    await expect(sheet.locator('.face-preview img')).toHaveCount(0)
    await expect(sheet.locator('.face-preview .face')).toHaveAttribute('data-theme','robot')
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(studio.calls.some((c) => c.method === 'agents.update')).toBe(false)
    await expect(sheet).toHaveCount(0)
    await page.bringToFront()
    await row(page, maple).click()
    await expect(chat.getByRole('textbox')).toHaveValue('Linked Maple text')
    await expect(chat.locator('.chat-title .face')).toHaveAttribute('data-theme', 'robot')
    await expect(chat.locator('img')).toHaveCount(0)
    expect(JSON.stringify(await page.evaluate(() => window.hq.call('linkedBots', {})))).not.toMatch(
      /data:image|photoData|source-only|Nova’s source text/,
    )
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Hermes source text')
    await resize(520, 500)
    await remote.bringToFront()
    await button(remote, 'Show sidebar').click()
    server.threads.set('jasper-review', [])
    server.titles.set('jasper-review', 'Review proofs')
    await row(remote, jasperLink).press('Enter')
    const main = remote.getByRole('dialog', { name: 'Jasper · Main chat' })
    await main.getByRole('textbox').fill('Separate main draft')
    await main.getByRole('button', { name: 'Chats', exact: true }).press('Enter')
    await button(remote, 'Review proofs').press('Enter')
    const reverse = remote.getByRole('dialog', { name: 'Jasper · Review proofs' })
    await reverse.getByRole('textbox').fill('Linked Jasper text')
    await reverse.getByRole('button', { name: 'Edit Bot' }).click()
    await expect(inPlace(remote, 'Edit Bot').getByLabel('Bot name')).toHaveValue('Jasper')
    await inPlace(remote, 'Edit Bot').getByRole('button', { name: 'Change Face' }).click()
    const local = inPlace(remote, 'Edit Face')
    await local.getByRole('button', { name: 'Matrix', exact: true }).press('Enter')
    await expect(local.locator('.face-preview .face')).toHaveAttribute('data-theme', 'matrix')
    await local.screenshot({ path: info.outputPath('linked-editor-dark.png'), scale: 'css' })
    await local.getByRole('button', { name: 'Save', exact: true }).press('Enter')
    await expect(local).toHaveCount(0)
    await button(remote, 'Cancel').click()
    await expect(page.locator('#composer')).toHaveValue('Hermes source text')
    await remote.bringToFront()
    await expect(reverse.locator('.chat-title .face')).toHaveAttribute('data-theme', 'matrix')
    await expect(reverse.getByRole('textbox')).toHaveValue('Linked Jasper text')
    await reverse.screenshot({ path: info.outputPath('linked-face-dark.png'), scale: 'css' })
    await reverse.getByRole('button', { name: 'Back to Jasper' }).press('Enter')
    await expect(main.getByRole('textbox')).toHaveValue('Separate main draft')
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Nova’s source text')
    await button(remote, 'Search').click()
    await remote.getByRole('combobox').fill('Jasper Local Hermes')
    await expect(remote.getByRole('option').first().locator('.face')).toHaveAttribute('data-theme', 'matrix')
    expect(server.calls.filter((c) => c.method === 'profiles.configure').map((c) => c.params.name)).toEqual([
      'jasper',
    ])
    expect(
      studio.calls.some((c) => ['agents.update', 'chat.send', 'approval.resolve'].includes(c.method)),
    ).toBe(false)
  } finally {
    studio.close()
  }
})

test('linked Bot Info uses the source model, instructions and handle while retaining both chat selections', async ({
  hq,
}, info) => {
  const { page, server, app } = hq
  const studio = await gateway(false)
  let model = 'sample/writer'
  try {
    studio.methods['agents.list'] = () => ({
      defaultId: 'main',
      mainKey: 'main',
      agents: [
        { id: 'main', name: 'Nova', model: { primary: 'sample/writer' } },
        { id: 'maple', name: 'Maple', model: { primary: model } },
      ],
    })
    studio.methods['agents.update'] = (params) => {
      model = params.model
      return { ok: true, agentId: params.agentId }
    }
    const remote = await openStudio(hq, studio, true)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await remote.locator('#composer').fill('Do not move Nova')
    await choose(remote, true, /Jasper.*Local Hermes/)
    await page.bringToFront()
    await page.locator('.bot-button[data-profile="default"]').click()
    await page.locator('#composer').fill('Do not move Hermes')
    await choose(page, false, /Maple.*Print shop/)
    await command(page, maple, 'Pin Bot')
    await win.evaluate((w) => w.setSize(520, 500))
    await win.dispose()
    await row(page, maple).press('Shift+F10')
    await page.getByRole('menuitem', { name: /Bot Info.*Print shop/ }).press('Enter')
    await openFull(page)
    const source = botInfo(remote)
    const brain = source.getByRole('tab', { name: 'Brain' })
    await expect(brain).toBeFocused()
    await expect(source).toContainText('@maple')
    await expect(source.getByText(/This chat/)).toHaveCount(0)
    await remote.screenshot({ path: info.outputPath('linked-info-compact.png'), scale: 'css' })
    await brain.press('ArrowRight')
    const preview = source.getByRole('textbox', { name: 'Bot instructions' })
    await expect(preview).toHaveValue('Fictional notes for maple')
    await expect(preview).not.toBeEditable()
    await source.getByRole('button', { name: /Agent files/ }).click()
    await expect(remote.getByLabel('OpenClaw section')).toHaveValue('agentFiles')
    await remote.keyboard.press('Escape')
    await source.getByRole('tab', { name: 'Instructions' }).press('End')
    await expect(source.getByText('Name and face')).toBeVisible()
    await source.getByRole('tab', { name: 'Profile & connections' }).press('Home')
    await source.getByRole('button', { name: /Default model/ }).click()
    const picker = remote.getByRole('dialog', { name: 'Bot model' })
    await expect(picker).toContainText('Maple · OpenClaw agent')
    await picker.locator('.model-choice[title="proofreader"]').click()
    await button(remote, 'Save model').click()
    await expect(picker.getByRole('alert')).toContainText('shared default for @maple')
    expect(studio.calls.filter((c) => c.method === 'agents.update')).toHaveLength(0)
    await button(remote, 'Confirm').click()
    await expect(picker).toHaveCount(0)
    expect(studio.calls.filter((c) => c.method === 'agents.update').map((c) => c.params)).toEqual([
      { agentId: 'maple', model: 'sample/proofreader' },
    ])
    await button(remote, 'Close Bot Info').click()
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(remote.locator('#composer')).toHaveValue('Do not move Nova')
    await expect(remote.locator('#composer')).toBeFocused()
    await searchAction(remote, 'Bot Info Jasper Local Hermes', 'Bot Info · Jasper')
    await openFull(remote)
    const local = botInfo(page)
    await expect(local).toContainText('@jasper')
    await expect(local.getByText(/This chat/)).toHaveCount(0)
    await local.getByRole('button', { name: /Default model/ }).click()
    await expect(page.getByRole('dialog', { name: 'Bot model' })).toContainText('Jasper · Hermes profile')
    await page.keyboard.press('Escape')
    await local.getByRole('tab', { name: 'Instructions' }).click()
    const instructions = local.getByRole('textbox', { name: 'Bot instructions' })
    await expect(instructions).toBeEditable()
    await instructions.fill('Use the private Jasper workspace.')
    await page.locator('.bot-button[data-profile="default"]').press('Shift+F10')
    await item(page, 'Bot Info').press('Enter')
    const discard = page.getByRole('dialog', { name: 'Discard changes to Jasper?' })
    await discard.getByRole('button', { name: 'Keep editing' }).press('Enter')
    await expect(instructions).toHaveValue('Use the private Jasper workspace.')
    await button(page, 'Edit Bot').click()
    await expect(editor(page).getByRole('button', { name: /Change handle/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(instructions).toHaveValue('Use the private Jasper workspace.')
    await button(page, 'Review instructions').click()
    expect(server.souls.get('jasper')).toBeUndefined()
    await button(page, 'Save instructions').click()
    await expect(local.getByText('Instructions saved.')).toBeVisible()
    expect(server.souls.get('jasper')).toBe('Use the private Jasper workspace.')
    expect(server.souls.get('default')).toBeUndefined()
    await page.keyboard.press('Escape')
    await expect(page.locator('.chat-title')).toContainText('Hermes')
    await expect(page.locator('#composer')).toHaveValue('Do not move Hermes')
    await remote.bringToFront()
    await button(remote, 'Show sidebar').click()
    await row(remote, jasperLink).click()
    const chat = remote.getByRole('dialog', { name: 'Jasper · Main chat' })
    await chat.getByRole('textbox').fill('Linked draft')
    await chat.getByRole('button', { name: 'Bot Info' }).press('Enter')
    await openFull(remote)
    await expect(local.getByRole('tab', { name: 'Brain' })).toBeFocused()
    await expect(local).toContainText('@jasper')
    await page.keyboard.press('Escape')
    await remote.bringToFront()
    await expect(chat.getByRole('textbox')).toHaveValue('Linked draft')
    await expect(chat).not.toContainText('private Jasper workspace')
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Do not move Nova')
    expect(
      studio.calls.some((c) => ['sessions.patch', 'chat.send', 'approval.resolve'].includes(c.method)),
    ).toBe(false)
    expect(server.calls.some((c) => ['prompt.submit', 'approval.respond'].includes(c.method))).toBe(false)
  } finally {
    studio.close()
  }
})
