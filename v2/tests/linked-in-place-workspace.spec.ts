import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { answer } from './support/answer'
import { gateway, openStudio } from './support/open-claw'

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const row = (page: Page, title: string) => page.getByTitle(title, { exact: true })
const linked = (page: Page) => page.getByRole('region', { name: 'Linked Bots' })
const maple = 'Maple · @maple · Print shop'
const nova = 'Nova · @main · Print shop'

async function add(page: Page, address: string, management = false) {
  await page.evaluate(
    ({ address, management }) =>
      window.hq.call('openClawAdd', {
        address,
        management,
        name: 'Print shop',
        method: 'token',
        secret: 'fictional-token',
        stayInPicker: true,
      }),
    { address, management },
  )
}
async function picker(page: Page) {
  await button(page, 'Create chat or group').click()
  await item(page, 'Add Bots from gateways').click()
  return dialog(page, 'Add Bots from gateways')
}
async function act(page: Page, title: string, name: string) {
  await row(page, title).press('Shift+F10')
  await item(page, name).press('Enter')
}
const group = (page: Page, name: string) =>
  page.locator('.bot-group').filter({ has: page.getByRole('button', { name, exact: true }) })
const names = (page: Page, name: string) => group(page, name).locator('.bot-name').allTextContents()

test('All Bots leaves one out and takes it back, and dead links go together', async ({
  hq: { app, page },
}, info) => {
  await jasper(page)
  const studio = await gateway(false)
  let open = true
  try {
    await add(page, studio.address)
    const links = await picker(page)
    const all = links.getByRole('switch', { name: /All Bots from Print shop/ })
    const one = links.getByRole('switch', { name: /Maple/ })
    await all.click()
    await expect(one).toBeChecked()
    await one.click()
    await expect(one).not.toBeChecked()
    await expect(all).toBeChecked()
    await links.screenshot({ path: info.outputPath('all-but-one.png'), scale: 'css' })
    await button(page, 'Done').click()
    await expect(linked(page).locator('.bot-name')).toHaveText(['Nova'])
    // Bots that arrive later still appear. The one left out does not.
    studio.methods['agents.list'] = () => ({
      defaultId: 'main',
      mainKey: 'main',
      agents: [
        { id: 'main', name: 'Nova' },
        { id: 'maple', name: 'Maple' },
        { id: 'fern', name: 'Fern' },
      ],
    })
    await picker(page)
    await expect(links.getByRole('switch', { name: /Fern/ })).toBeChecked()
    await one.click()
    await expect(one).toBeChecked()
    await all.click()
    await expect(one).not.toBeChecked()
    await one.click()
    await links.getByRole('switch', { name: /Nova/ }).click()
    await expect(links.getByRole('button', { name: /Remove unavailable links/ })).toHaveCount(0)
    await button(page, 'Done').click()
    await expect(linked(page).locator('.bot-name')).toHaveText(['Nova', 'Maple'])
    open = false
    studio.close()
    await picker(page)
    const clear = links.getByRole('button', { name: 'Remove unavailable links (2)' })
    // Out of reach is not gone: the links wait for it.
    await expect(links.getByText('Offline', { exact: true })).toBeVisible({ timeout: 20000 })
    await expect(clear).toHaveCount(0)
    await expect(one).toBeChecked()
    await button(page, 'Done').click()
    await expect(linked(page).locator('.bot-name')).toHaveText(['Nova', 'Maple'])
    const { sources } = await page.evaluate(() => window.hq.call('linkedBots', {}))
    await answer(app, page, 'linkedBots', {
      sources,
      directory: [
        {
          id: sources[0].id,
          name: 'Print shop',
          engine: 'openclaw',
          state: 'offline',
          signedOut: true,
          bots: [],
        },
      ],
    })
    await picker(page)
    await expect(clear).toBeVisible()
  } finally {
    if (open) studio.close()
  }
})

test('a linked Bot sits in a section among local ones, by menu and by drag, and follows its new name', async ({
  hq,
}, info) => {
  const { page, server } = hq
  await jasper(page)
  const studio = await gateway(false)
  try {
    await add(page, studio.address)
    const links = await picker(page)
    await links.getByRole('switch', { name: /All Bots from Print shop/ }).click()
    await button(page, 'Done').click()
    // Keep both ends of the drag on screen.
    await group(page, 'Work').getByRole('button', { name: 'Work', exact: true }).click()
    const locals = await names(page, 'Home')
    await row(page, maple).press('Shift+F10')
    await item(page, 'Move to section').press('ArrowRight')
    await page.getByRole('menuitemradio', { name: 'Home', exact: true }).press('Enter')
    await expect.poll(() => names(page, 'Home')).toEqual(['Maple', ...locals])
    await expect(linked(page).locator('.bot-name')).toHaveText(['Nova'])
    await act(page, maple, 'Move down')
    await expect.poll(() => names(page, 'Home')).toEqual([locals[0], 'Maple', ...locals.slice(1)])
    await expect(row(page, maple)).toBeFocused()
    // A drop on a local row lands in its place.
    await row(page, nova).dragTo(group(page, 'Home').locator('.bot-button').first())
    await expect.poll(() => names(page, 'Home')).toEqual(['Nova', locals[0], 'Maple', ...locals.slice(1)])
    await expect(linked(page)).toHaveCount(0)
    await group(page, 'Home').scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('section.png'), scale: 'css' })

    await button(page, 'Home section actions').click()
    await item(page, 'Rename section').click()
    await dialog(page, 'Rename section').getByRole('textbox').fill('House')
    await button(page, 'Save').click()
    await expect.poll(() => names(page, 'House')).toEqual(['Nova', locals[0], 'Maple', ...locals.slice(1)])
    const { page: next } = await hq.relaunch()
    await expect.poll(() => names(next, 'House')).toEqual(['Nova', locals[0], 'Maple', ...locals.slice(1)])
    await row(next, maple).press('Shift+F10')
    await item(next, 'Move to section').press('ArrowRight')
    await expect(next.getByRole('menuitemradio', { name: 'House', exact: true })).toBeChecked()
    await item(next, 'Remove from section').press('Enter')
    await expect(linked(next).locator('.bot-name')).toHaveText(['Maple'])
    // Placement belongs to this window. Neither gateway heard about it.
    expect(
      server.calls.some((c) => c.method === 'profiles.configure' && /maple|main/.test(c.params.name)),
    ).toBe(false)
    expect(studio.calls.some((c) => c.method === 'agents.update')).toBe(false)
  } finally {
    studio.close()
  }
})

test('name, emoji, model, instructions and face of a linked Bot are saved from this window', async ({
  hq,
}, info) => {
  const { page, app } = hq
  const studio = await gateway(false)
  const agent = { id: 'maple', name: 'Maple', identity: { emoji: '🍁' }, model: { primary: 'sample/writer' } }
  let soul = 'Keep it short.'
  try {
    studio.methods['agents.list'] = () => ({
      defaultId: 'main',
      mainKey: 'main',
      agents: [{ id: 'main', name: 'Nova' }, agent],
    })
    studio.methods['agents.update'] = ({ agentId, name, emoji, model }) => {
      if (name) agent.name = name
      if (emoji) agent.identity.emoji = emoji
      if (model) agent.model.primary = model
      return { ok: true, agentId }
    }
    studio.methods['agents.files.get'] = ({ agentId, name }) => ({
      agentId,
      file: { name, content: soul, hash: 'b'.repeat(64) },
    })
    studio.methods['agents.files.set'] = ({ content }) => {
      soul = content
      return { ok: true }
    }
    const remote = await openStudio(hq, studio, true)
    await page.bringToFront()
    await page.locator('#composer').fill('Keep my words')
    const links = await picker(page)
    await links.getByRole('switch', { name: /Maple/ }).click()
    await button(page, 'Done').click()

    await row(page, maple).press('Shift+F10')
    await page.getByRole('menuitem', { name: /^Bot Info/ }).press('Enter')
    const details = dialog(page, 'Bot Info')
    await expect(details).toContainText('Print shop')
    await expect(details).toContainText('writer')
    await details.screenshot({ path: info.outputPath('info.png'), scale: 'css' })
    await details.getByRole('button', { name: 'Edit Bot' }).click()
    const edit = dialog(page, 'Edit Bot')
    await expect(edit.getByLabel('Emoji')).toHaveValue('🍁')
    await expect(edit.getByRole('button', { name: 'Save' })).toBeDisabled()
    await edit.getByLabel('Bot name').fill('Maple Press')
    await edit.getByLabel('Emoji').fill('🖨️')
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'Discard Bot changes?')).toBeVisible()
    await button(page, 'Keep editing').click()
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(edit).toHaveCount(0)
    await expect(details).toContainText('Maple Press')

    await details.getByRole('button', { name: /^Default Model/ }).click()
    const model = dialog(page, 'Default Model')
    await model.getByRole('searchbox').fill('proof')
    await model.getByRole('button', { name: 'proofreader' }).click()
    await model.getByRole('button', { name: 'Save' }).click()
    await expect(model.getByRole('alert')).toContainText('shared default for @maple')
    expect(agent.model.primary).toBe('sample/writer')
    await model.screenshot({ path: info.outputPath('model.png'), scale: 'css' })
    await model.getByRole('button', { name: 'Use Model' }).click()
    await expect(model).toHaveCount(0)
    expect(agent.model.primary).toBe('sample/proofreader')

    await details.getByRole('button', { name: 'Instructions' }).click()
    const words = dialog(page, 'Instructions')
    await expect(words.getByRole('textbox')).toHaveValue('Keep it short.')
    await words.getByRole('textbox').fill('Keep it kind.')
    // Someone else saves first. Their version is never replaced unseen.
    soul = 'Changed elsewhere.'
    await words.getByRole('button', { name: 'Save' }).click()
    await expect(words.getByRole('alert')).toContainText('changed while you were editing')
    soul = 'Keep it short.'
    await words.getByRole('button', { name: 'Save' }).click()
    await expect(words).toHaveCount(0)
    expect(soul).toBe('Keep it kind.')

    await details.getByRole('button', { name: 'Change Face' }).click()
    const face = dialog(page, 'Edit Face')
    await face.getByRole('group', { name: 'Face theme' }).getByRole('button', { name: 'Robot' }).click()
    await face.screenshot({ path: info.outputPath('face.png'), scale: 'css' })
    await face.getByRole('button', { name: 'Save' }).click()
    await expect(face).toHaveCount(0)
    await button(page, 'Done').click()
    const renamed = row(page, 'Maple Press · @maple · Print shop')
    await expect(renamed.locator('.face')).toHaveAttribute('data-theme', 'robot')
    await expect(page.locator('#composer')).toHaveValue('Keep my words')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    // Its own window hears about it without being opened.
    await expect
      .poll(() =>
        remote.evaluate(() =>
          document.querySelector('.bot-button[data-profile="maple"]')?.getAttribute('title'),
        ),
      )
      .toBe('Maple Press')
    expect(app.windows()).toHaveLength(2)
    expect(studio.calls.filter((c) => c.method === 'agents.update').map((c) => c.params)).toEqual([
      { agentId: 'maple', name: 'Maple Press', emoji: '🖨️' },
      { agentId: 'maple', model: 'sample/proofreader' },
    ])
    await expect(
      page.evaluate(async () => {
        const { sources } = await window.hq.call('linkedBots', {})
        return window.hq.call('linkedProfile', { id: sources[0].id, profile: 'main', action: 'read' })
      }),
    ).rejects.toThrow(/link changed/)
  } finally {
    studio.close()
  }
})

test('Bot Info lists recent chats, starts a new one, marks the chat and names its groups', async ({
  hq: { page, server },
}, info) => {
  for (const [id, title] of [
    ['jasper-a', 'Paper samples'],
    ['jasper-b', 'Brass finish'],
    ['jasper-c', 'Studio hours'],
    ['jasper-d', 'Older notes'],
  ]) {
    server.threads.set(id, [{ role: 'user', text: title, content: title, row_id: 1, timestamp: 1 }])
    server.titles.set(id, title)
  }
  await jasper(page)
  await page.locator('.bot-button[data-profile="jasper"]').press('Shift+F10')
  await item(page, 'Bot Info').press('Enter')
  const main = page.getByRole('main', { name: 'Bot Info' })
  await expect(main.locator('.manage-status')).toContainText(/Active/)
  await main.getByRole('tab', { name: 'Activity' }).click()
  const chats = main.locator('.section').filter({ hasText: 'Conversations' })
  await expect(
    chats.getByRole('button', { name: /Paper samples|Brass finish|Studio hours|Older notes/ }),
  ).toHaveCount(3)
  await expect(chats.getByRole('button', { name: 'Chat history' })).toBeVisible()
  await chats.getByRole('button', { name: 'Mark Bot Chat as Unread' }).click()
  await expect(chats.getByRole('button', { name: 'Mark Bot Chat as Read' })).toBeVisible()
  await chats.getByRole('button', { name: 'Mark Bot Chat as Read' }).click()
  await expect(main.getByRole('button', { name: 'Add to Group Chat…' })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('activity.png'), scale: 'css' })
  await chats
    .getByRole('button', { name: /Paper samples|Brass finish|Studio hours|Older notes/ })
    .first()
    .click()
  await expect(main).toHaveCount(0)
  await expect(page.locator('.chat-title')).toContainText(
    /Paper samples|Brass finish|Studio hours|Older notes/,
  )
})
