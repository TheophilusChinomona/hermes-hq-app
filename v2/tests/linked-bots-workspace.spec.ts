import { expect, jasper, test } from './support/fixture'
import { gateway, intro, openStudio } from './support/open-claw'
import type { Page } from '@playwright/test'

const title = 'Add Bots from gateways'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const picker = (page: Page) => page.getByRole('dialog', { name: title })
const linked = (page: Page) => page.getByRole('region', { name: 'Linked Bots' })

async function search(page: Page, query: string) {
  await button(page, 'Search').click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill(query)
  await input.press('Enter')
}

test('the Hermes picker offers connection setup and returns to the original Bot and draft', async ({
  hq: { page },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('Stay with Jasper')
  await button(page, 'Create chat or group').press('Enter')
  await page.getByRole('menuitem', { name: title }).click()
  await expect(picker(page).getByRole('searchbox')).toBeFocused()
  await expect(picker(page)).toContainText('Connect another gateway to choose its Bots')
  await button(page, 'Connect to OpenClaw').click()
  await expect(page.getByRole('dialog', { name: 'Connect to OpenClaw' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Stay with Jasper')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
})

test('individual and whole OpenClaw links use the owning account without changing either draft', async ({
  hq,
}, info) => {
  test.setTimeout(120000)
  const { page, resize, server } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.locator('#composer').fill('Print shop only')
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await page.locator('#composer').fill('Local draft')
    await search(page, title)
    const dialog = picker(page)
    const maple = dialog.getByRole('switch', { name: /Maple/ })
    const all = dialog.getByRole('switch', { name: 'All Bots from Print shop' })
    await expect(maple).toBeVisible()
    await expect(dialog).not.toContainText('Jasper')
    await maple.press('Space')
    await expect(maple).toBeChecked()
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect(maple).toBeChecked()
        expect(await dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
          true,
        )
        await dialog.screenshot({
          path: info.outputPath('links-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
        })
      }
    }
    await resize(1440, 900)
    await button(page, 'Done').click()
    await expect(linked(page)).toContainText('Maple')
    await expect(linked(page)).not.toContainText('Nova')
    await linked(page).getByRole('button', { name: /Maple/ }).click()
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    const composer = chat.getByRole('textbox')
    await expect(composer).toBeFocused()
    await composer.fill('Review this sketch')
    await composer.press('Enter')
    const call = () => studio.calls.find((c) => c.method === 'chat.send')?.params
    await expect
      .poll(call)
      .toMatchObject({ agentId: 'maple', sessionKey: 'agent:maple:main', message: 'Review this sketch' })
    const reply = { sessionKey: 'agent:maple:main', runId: call()!.idempotencyKey }
    studio.event('chat', {
      ...reply,
      seq: 1,
      state: 'delta',
      message: { role: 'assistant', content: 'Blue ink' },
    })
    await expect(chat).toContainText('Blue ink')
    studio.event('chat', {
      ...reply,
      seq: 2,
      state: 'final',
      message: { role: 'assistant', content: 'Blue ink works.' },
    })
    await expect(chat).toContainText('Blue ink works.')
    await expect(chat.getByText('Review this sketch', { exact: true })).toHaveCount(1)
    await composer.fill('Later for Maple')
    await chat.screenshot({ path: info.outputPath('links-chat.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(remote.locator('#composer')).toHaveValue('Print shop only')
    await linked(page).getByRole('button', { name: /Maple/ }).click()
    await expect(composer).toHaveValue('Later for Maple')
    await page.keyboard.press('Escape')
    await button(page, 'Manage linked Bots').click()
    await all.click()
    await expect(maple).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(linked(page).locator('.bot-button')).toHaveCount(2)
    await page.reload()
    await expect(linked(page).locator('.bot-button')).toHaveCount(2)
    await search(page, 'Nova Print shop')
    const nova = page.getByRole('dialog', { name: 'Nova · Main chat' })
    await expect(nova).toContainText(intro)
    await expect(nova).not.toContainText('Private chain')
    await expect(nova.getByRole('textbox')).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Print shop only')
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Gateways', exact: true })
      .click()
    await page.getByRole('button', { name: /Add Bots from gateways/ }).click()
    await all.click()
    await expect(maple).toBeChecked()
    await expect(maple).toBeEnabled()
    await maple.click()
    await button(page, 'Done').click()
    await expect(page.getByRole('dialog', { name: 'Gateways', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(linked(page)).toHaveCount(0)
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
    expect(studio.calls.filter((c) => ['chat.send', 'sessions.create'].includes(c.method))).toHaveLength(1)
  } finally {
    studio.close()
  }
})

test('an OpenClaw destination can link one Hermes main chat and return to its own unsent text', async ({
  hq,
}) => {
  const { page, app } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await win.dispose()
    await remote.locator('#composer').fill('Only for Nova')
    await button(remote, 'Create chat or section').click()
    await remote.getByRole('menuitem', { name: title }).click()
    const dialog = picker(remote)
    await dialog.getByRole('searchbox').fill('Jasper')
    const jasperSwitch = dialog.getByRole('switch', { name: /Jasper.*Local Hermes/ })
    await expect(jasperSwitch).toBeVisible()
    await expect(dialog.getByRole('switch')).toHaveCount(1)
    await jasperSwitch.click()
    await button(remote, 'Done').click()
    await expect(linked(remote).locator('.bot-button')).toHaveCount(1)
    await page.locator('#composer').fill('For Jasper')
    await page.locator('.bot-button[data-profile="default"]').click()
    await expect(page.locator('.chat-title')).not.toContainText('Jasper')
    await linked(remote)
      .getByRole('button', { name: /Jasper/ })
      .click()
    const chat = remote.getByRole('dialog', { name: 'Jasper · Main chat' })
    await expect(chat).toContainText('All set for Friday.')
    await chat.getByRole('textbox').fill('Check the proof')
    await chat.getByRole('button', { name: 'Send message' }).click()
    await expect(chat).toContainText('Received Check the proof')
    expect(hq.server.calls.filter((c) => c.method === 'prompt.submit')).toMatchObject([
      { profile: 'jasper', params: { session_id: 'jasper-main', text: 'Check the proof' } },
    ])
    await remote.keyboard.press('Escape')
    await expect(page.locator('.chat-title')).not.toContainText('Jasper')
    await page.getByTitle('Jasper', { exact: true }).click()
    await expect(page.locator('#composer')).toHaveValue('For Jasper')
    await expect(remote.locator('#composer')).toHaveValue('Only for Nova')
    await expect(linked(page)).toHaveCount(0)
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})

test('a pinned gateway can open a linked read-only main chat while the source window is closed', async ({
  hq,
}) => {
  const { page, app } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await remote.close()
    await expect.poll(() => app.windows().length).toBe(1)
    const bar = page.locator('.place-bar')
    await bar.getByRole('button', { name: 'More' }).click()
    const menu = page.getByRole('group', { name: 'More destinations' })
    await menu.getByRole('button', { name: 'Pin Gateways', exact: true }).click()
    await page.keyboard.press('Escape')
    await bar.getByRole('button', { name: 'Gateways', exact: true }).click()
    await page.getByRole('button', { name: /Add Bots from gateways/ }).click()
    const nova = picker(page).getByRole('switch', { name: /Nova/ })
    await nova.click()
    await expect(nova).toBeChecked()
    await button(page, 'Done').click()
    await page.keyboard.press('Escape')
    await linked(page).getByRole('button', { name: /Nova/ }).click()
    const chat = page.getByRole('dialog', { name: 'Nova · Main chat' })
    await expect(chat).toContainText(intro)
    await expect(chat).toContainText('read-only')
    await expect(chat.getByRole('textbox')).toBeDisabled()
    expect(app.windows()).toHaveLength(1)
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})
