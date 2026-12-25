import { here } from './support/platform'
import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { settingsGateway } from './support/settings-gateway'

test.use({ withAgent: true })

const row = (page: Page, profile: string) => page.locator(`.bot-button[data-profile="${profile}"]`)
async function botMenu(page: Page, id: string, command: string) {
  await row(page, id).click({ button: 'right' })
  await page.getByRole('menuitem', { name: command, exact: true }).press('Enter')
}
async function search(page: Page, term: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const field = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await field.fill(term)
  await field.press('Enter')
}
async function instructions(page: Page) {
  await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Bot Info', exact: true }).press('Enter')
  const panel = page.getByRole('main', { name: 'Bot Info' })
  await panel.getByRole('tab', { name: /Instructions/ }).click()
  return panel
}
const draft = (page: Page, profile = 'jasper') =>
  page.evaluate((profile) => window.hq.call('instructions', { profile, action: 'read' }), profile)

test('a portrait-only edit keeps newer profile text, and a display rename never changes the selected handle', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const input = page.locator('#composer')
  await input.fill('Private Jasper draft')
  const atlas = server.profiles.find((p) => p.name === 'atlas')!
  await botMenu(page, 'atlas', 'Edit Bot')
  const edit = page.getByRole('dialog', { name: 'Edit Bot' })
  await edit.getByRole('button', { name: 'Blue', exact: true }).click()
  atlas.ui_meta['hermes-bots'].title = 'Studio writer'
  atlas.ui_meta['hermes-bots'].description = 'Edited elsewhere'
  atlas.ui_meta_revisions['hermes-bots']++
  await edit.getByRole('button', { name: 'Save', exact: true }).press('Enter')
  await expect(edit).toBeHidden()
  expect(atlas.ui_meta['hermes-bots']).toMatchObject({
    title: 'Studio writer',
    description: 'Edited elsewhere',
  })
  await page.reload()
  await expect(row(page, 'atlas')).toHaveAttribute('title', 'Studio writer')
  await botMenu(page, 'atlas', 'Edit Bot')
  await edit.getByLabel('Bot name').fill('Jasper')
  await edit.getByRole('button', { name: 'Save', exact: true }).press('Enter')
  await expect(row(page, 'atlas')).toHaveAttribute('title', 'Jasper')
  await expect(row(page, 'jasper')).toHaveAttribute('aria-current', 'page')
  await expect(input).toHaveValue('Private Jasper draft')
  // Keep the OS clipboard untouched.
  await page.evaluate(
    () =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text
          },
        },
      }) && true,
  )
  await botMenu(page, 'atlas', 'Copy Bot handle')
  await expect(page.locator('body')).toHaveAttribute('data-copied', '@atlas')
  await row(page, 'atlas').press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Mute Bot', exact: true }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'Until I unmute' }).press('Enter')
  await page.reload()
  await row(page, 'atlas').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Unmute', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await row(page, 'jasper').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Mute Bot', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await botMenu(page, 'default', 'Edit Bot')
  await expect(edit.getByRole('button', { name: /Delete Bot|Change handle/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue('Private Jasper draft')
  expect(server.calls.filter((c) => c.method === 'profiles.configure').map((c) => c.params.name)).toEqual([
    'atlas',
    'atlas',
  ])
  expect(server.calls.some((c) => c.method === 'profiles.create' || c.method === 'prompt.submit')).toBe(false)
})

test('the compact portrait editor keeps the crop visible during keyboard adjustments and Cancel writes nothing', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  await botMenu(page, 'atlas', 'Edit Bot')
  await resize(520, 500)
  const editor = page.getByRole('dialog', { name: 'Edit Bot' })
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 120
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ef9540'
    ctx.fillRect(0, 0, 120, 120)
    ctx.fillStyle = '#4178d2'
    ctx.fillRect(120, 0, 120, 120)
    return canvas.toDataURL().split(',')[1]
  })
  await editor.locator('input[type=file]').setInputFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  })
  const preview = editor.locator('.face-preview img')
  await expect(preview).toBeVisible()
  const original = await preview.getAttribute('src')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await editor.getByRole('slider', { name: 'Zoom' }).press('ArrowRight')
    await editor.getByRole('slider', { name: 'Horizontal' }).press(colorScheme === 'light' ? 'Home' : 'End')
    await editor.getByRole('slider', { name: 'Vertical' }).press('ArrowLeft')
    await expect(preview).not.toHaveAttribute('src', original!)
    await expect(preview).toBeInViewport({ ratio: 0.99 })
    await editor.screenshot({ path: info.outputPath('crop-' + colorScheme + '.png'), scale: 'css' })
    await editor.getByRole('button', { name: 'Center photo' }).press('Enter')
    await expect(preview).toHaveAttribute('src', original!)
  }
  await editor.getByRole('button', { name: 'Cancel' }).press('Enter')
  await expect(editor).toBeHidden()
  expect(server.calls.filter((c) => ['profiles.configure', 'profiles.set_asset'].includes(c.method))).toEqual(
    [],
  )
})

test('compare identifies the owner and resolves an exact handle ahead of a same-name description match', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  server.profiles.find((p) => p.name === 'atlas')!.ui_meta['hermes-bots'].title = 'Jasper'
  server.profiles.find((p) => p.name === 'scout')!.ui_meta['hermes-bots'].description = 'Check with @atlas'
  server.souls.set('atlas', 'Private fixture instructions')
  await page.reload()
  await page.locator('#composer').fill('Stay with Jasper')
  await search(page, 'Compare Bots')
  const panel = page.getByRole('dialog', { name: 'Compare Bots' })
  const field = panel.getByRole('searchbox')
  await expect(field).toHaveAccessibleName(/Jasper.*@jasper/)
  await field.fill('@atl')
  await field.press('Enter')
  await expect(field).toBeFocused()
  await field.fill('@ATLAS')
  await field.press('Enter')
  const table = panel.getByRole('table', { name: 'Bot profiles' })
  await expect(table.getByRole('columnheader')).toHaveText(['Profile', /Jasper.*@jasper/, /Jasper.*@atlas/])
  await expect(table).not.toContainText('Private fixture instructions')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Stay with Jasper')
  expect(
    server.calls.filter((c) => ['profiles.configure', 'profiles.create', 'prompt.submit'].includes(c.method)),
  ).toEqual([])
})

test('an instruction conflict keeps the local proposal for a new review without discarding either version', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  await page.locator('#composer').fill('Keep this chat draft')
  const panel = await instructions(page)
  const field = panel.getByLabel('Bot instructions')
  const proposed = 'Studio proposal\n  With formatting'
  await field.fill(proposed)
  await panel.getByRole('button', { name: 'Review instructions' }).press('Enter')
  const savedElsewhere = 'New revision on the other client'
  server.souls.set('jasper', savedElsewhere)
  const save = panel.getByRole('button', { name: 'Save instructions' })
  await save.press('Enter')
  await expect(panel.getByRole('alert')).toContainText('Another client changed')
  await expect(panel).toContainText('Latest saved instructions')
  await expect(panel).toContainText(savedElsewhere)
  await expect(field).toHaveValue(proposed)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await panel.screenshot({ path: info.outputPath('instruction-conflict.png'), scale: 'css' })
  const review = panel.getByRole('button', { name: 'Review instructions' })
  await expect(review).toBeDisabled()
  await panel.getByRole('button', { name: 'Use latest version for review' }).press('Enter')
  await expect.poll(() => draft(page)).toEqual({ original: savedElsewhere, text: proposed })
  await expect.poll(() => draft(page, 'atlas')).toBeUndefined()
  await review.press('Enter')
  expect(server.calls.filter((c) => c.method === 'profiles.configure')).toHaveLength(0)
  await save.press('Enter')
  await expect.poll(() => draft(page)).toBeUndefined()
  expect(server.calls.filter((c) => c.method === 'profiles.configure')).toMatchObject([
    {
      params: { name: 'jasper', soul: proposed },
    },
  ])
  await expect(panel.getByRole('status')).toContainText('Instructions saved')
  await panel.getByRole('button', { name: 'Close Bot Info' }).press('Enter')
  await expect(page.locator('#composer')).toHaveValue('Keep this chat draft')
})

test('an unrelated profile response cannot reveal instructions or consume this Bot’s recovery copy', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const stored = { original: 'Original', text: 'Fictional private instructions' }
  await page.evaluate(
    (draft) => window.hq.call('instructions', { profile: 'jasper', action: 'remember', draft }),
    stored,
  )
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'profiles.describe' && params.name === 'jasper'
      ? { name: 'scout', soul: stored.text, model: {} }
      : answer(profile, method, params)
  const panel = await instructions(page)
  await expect(panel.getByRole('alert')).toContainText('Bot changed')
  await expect(panel.getByLabel('Bot instructions')).toHaveCount(0)
  await expect(panel).not.toContainText(stored.text)
  expect(await draft(page)).toEqual(stored)
  server.answer = answer
  await panel.getByRole('button', { name: 'Try again' }).click()
  await expect(panel.getByRole('button', { name: 'Restore draft' })).toBeEnabled()
  expect(server.calls.filter((c) => c.method === 'profiles.configure')).toHaveLength(0)
})

test('the signed-in fixture, local display name and same-handle instruction journals stay independent in read-only mode', async ({
  hq: { page, app, server },
}) => {
  const local = { original: 'Draft base', text: 'Local Jasper only' }
  await page.evaluate(
    (draft) => window.hq.call('instructions', { action: 'remember', profile: 'jasper', draft }),
    local,
  )
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Profile', exact: true }).press('Enter')
  const profile = page.getByRole('dialog', { name: 'Profile' })
  await expect(profile).toContainText(here('on this Mac'))
  await profile.getByLabel('Display name').fill('Local reviewer')
  await profile.getByRole('button', { name: 'Save' }).press('Enter')
  await settingsGateway(
    { page, app },
    async (_app, studio) => {
      studio.souls.set('jasper', 'Remote saved text')
    },
    async (remote) => {
      const directory = () => remote.evaluate(() => window.hq.call('gatewayList', undefined))
      const before = await directory()
      expect(before.active).toBeTruthy()
      expect(before.gateways.find((g) => g.id === before.active)?.name).toBe('Studio')
      expect(await draft(remote)).toBeUndefined()
      const remoteDraft = { original: 'Remote saved text', text: 'Remote proposal' }
      await remote.evaluate(
        (draft) => window.hq.call('instructions', { action: 'remember', profile: 'jasper', draft }),
        remoteDraft,
      )
      await search(remote, 'My profile')
      const name = remote.getByLabel('Display name', { exact: true })
      await name.fill('Fixture reviewer')
      await name.press('Enter')
      expect(await directory()).toEqual(before)
      await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
      await remote.reload()
      await expect(remote.locator('#composer')).toBeVisible()
      const info = await instructions(remote)
      const field = info.getByLabel('Bot instructions')
      await expect(field).toHaveValue('Remote saved text')
      await expect(field).not.toBeEditable()
      await expect(info.getByRole('button', { name: 'Restore draft' })).toHaveCount(0)
      await expect(info.getByRole('button', { name: 'Review instructions' })).toBeDisabled()
      await info.getByRole('button', { name: 'Edit Bot', exact: true }).press('Enter')
      const edit = remote.getByRole('dialog', { name: 'Edit Bot' })
      await expect(edit).toContainText('read-only')
      await expect(edit.getByLabel('Bot name')).toBeDisabled()
      for (const action of ['Save', 'Duplicate Bot…', 'Change handle…', 'Delete Bot…'])
        await expect(edit.getByRole('button', { name: action, exact: true })).toBeDisabled()
      await edit.getByRole('button', { name: 'Cancel' }).press('Enter')
      expect(await draft(remote)).toEqual(remoteDraft)
      expect(await directory()).toEqual(before)
    },
  )
  expect(await draft(page)).toEqual(local)
  await search(page, 'My profile')
  await expect(profile.getByLabel('Display name')).toHaveValue('Local reviewer')
  expect(server.calls.some((c) => c.method === 'profiles.configure' || c.method === 'prompt.submit')).toBe(
    false,
  )
})
