import { test, expect, hermesResponse, jasper } from './support/fixture'
import { localSource } from '../electron/connection'

test.use({ withAgent: true })

test('Bot Info keeps profile controls and the original draft together across window sizes', async ({
  hq: { page, resize, server },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.locator('#composer').fill('Keep this plan for later')
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const profile = page.getByRole('main', { name: 'Bot Info' })
  const brain = profile.getByRole('tab', { name: 'Brain' })
  await expect(brain).toHaveAttribute('aria-selected', 'true')
  await expect(profile.getByText('@jasper')).toBeVisible()
  await page.mouse.move(20, 550)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.screenshot({ path: 'test-results/profile-' + colorScheme + '.png', scale: 'css' })
    await profile.getByRole('button', { name: 'Edit Bot' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit Bot' })
    await edit.screenshot({ path: 'test-results/profile-face-' + colorScheme + '.png', scale: 'css' })
    const previous = await edit.locator('.shape-grid [aria-pressed=true]').getAttribute('aria-label')
    await edit.getByRole('button', { name: 'Shuffle face' }).click()
    await expect(edit.locator('.shape-grid [aria-pressed=true]')).not.toHaveAttribute('aria-label', previous!)
    await edit.getByRole('button', { name: 'Undo face change' }).click()
    await expect(edit.locator('.shape-grid [aria-pressed=true]')).toHaveAttribute('aria-label', previous!)
    await page.keyboard.press('Escape')
  }
  await brain.press('ArrowRight')
  const instructions = profile.getByRole('textbox', { name: 'Bot instructions' })
  await expect(instructions).toHaveValue('You are a helpful studio assistant.')
  await instructions.fill('Preview the new instructions')
  await profile.getByRole('tab', { name: /Instructions/ }).press('End')
  await expect(profile.getByText('Advanced settings')).toBeVisible()
  await profile.getByRole('tab', { name: 'Profile & connections' }).press('Home')
  await expect(brain).toBeFocused()
  await brain.press('ArrowRight')
  await expect(instructions).toHaveValue('Preview the new instructions')
  await instructions.press('Escape')
  const discard = page.getByRole('dialog', { name: 'Discard changes to Jasper?' })
  await expect(discard.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(instructions).toHaveValue('Preview the new instructions')
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(discard).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(instructions).toHaveValue('Preview the new instructions')
  await profile.getByRole('button', { name: 'Discard' }).click()
  await brain.click()
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await profile.getByRole('button', { name: 'Edit Bot' }).click()
  await expect(page.getByRole('button', { name: 'Preview animation' })).toBeHidden()
  const sheet = page.locator('.bot-editor')
  expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  await page.screenshot({ path: 'test-results/profile-small-face.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await profile.getByRole('button', { name: /Default model/ }).click()
  await expect(page.getByRole('dialog', { name: 'Bot model' })).toContainText('Jasper · Hermes profile')
  await page.keyboard.press('Escape')
  await profile.getByRole('button', { name: 'Close Bot Info' }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this plan for later')
  expect(server.calls.filter((c) => c.method === 'profiles.configure')).toHaveLength(0)
})

test('switching Bots asks about the current instructions before opening the requested destination', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  server.souls.set('scout', 'Use Scout’s saved instructions.')
  await page.locator('#composer').fill('Keep this chat draft')
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const info = page.getByRole('main', { name: 'Bot Info' })
  const tab = info.getByRole('tab', { name: /Instructions/ })
  const field = info.getByRole('textbox', { name: 'Bot instructions' })
  const discard = page.getByRole('dialog', { name: 'Discard changes to Jasper?' })
  const scout = page.getByTitle('Scout', { exact: true })
  await tab.click()
  await field.fill('Only for Jasper')
  await scout.click()
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(field).toHaveValue('Only for Jasper')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Scout')
  await search.press('Enter')
  await expect(discard).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(info.getByText('@jasper', { exact: true })).toBeVisible()
  await expect(field).toHaveValue('Only for Jasper')
  await scout.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot Info' }).click()
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(info.getByText('@scout')).toBeVisible()
  await tab.click()
  await expect(field).toHaveValue('Use Scout’s saved instructions.')
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this chat draft')
  expect(server.calls.filter((c) => c.method === 'profiles.configure')).toHaveLength(0)
})

test('an instruction review keeps the original revision across work and access changes', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const info = page.getByRole('main', { name: 'Bot Info' })
  const instructions = info.getByRole('tab', { name: /Instructions/ })
  await instructions.click()
  const field = info.getByRole('textbox', { name: 'Bot instructions' })
  await field.fill('My proposed instructions')
  await info.getByRole('button', { name: 'Review instructions' }).click()
  await info.getByRole('tab', { name: 'Activity' }).click()
  await info.getByRole('button', { name: 'Jobs' }).click()
  await expect(page.getByRole('main', { name: 'Jobs' })).toBeVisible()
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('jasper')
  await page.keyboard.press('Escape')
  await info.getByRole('tab', { name: 'Profile & connections' }).click()
  await info.getByRole('button', { name: 'Tools & permissions' }).click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  server.souls.set('jasper', 'Newer instructions from another client')
  await page.keyboard.press('Escape')
  await instructions.click()
  await expect(info.getByText('My proposed instructions')).toBeVisible()
  await info.getByRole('button', { name: 'Save instructions' }).click()
  await expect(info.getByRole('alert')).toContainText('Another client changed')
  expect(server.souls.get('jasper')).toBe('Newer instructions from another client')
  await info.getByRole('button', { name: 'Discard and reload' }).click()
  await expect(field).toHaveValue('Newer instructions from another client')
})

test('Brain opens reasoning for the intended profile, with changes staged for review', async ({
  hq: { page },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes settings schema')
  await jasper(page)
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  await page.getByRole('button', { name: /Reasoning effort/ }).click()
  const panel = page.getByRole('dialog', { name: 'Settings' })
  await expect(panel.getByRole('combobox', { name: 'Hermes profile' })).toHaveValue('jasper')
  await expect(panel.getByRole('searchbox', { name: 'Search Models & reasoning' })).toBeVisible()
  const effort = panel.getByRole('group', { name: 'Reasoning effort' })
  await expect(effort).toBeVisible(hermesResponse)
  await page.mouse.move(10, 80)
  await panel.screenshot({ path: 'test-results/profile-effort.png', scale: 'css' })
  const high = effort.getByRole('radio', { name: 'High', exact: true })
  if (await high.isChecked()) await effort.getByRole('radio', { name: 'Low', exact: true }).check()
  else await high.check()
  await expect(panel.getByRole('button', { name: 'Review changes' })).toBeEnabled()
  await panel.getByRole('button', { name: 'Undo Reasoning effort' }).click()
  await expect(panel.getByRole('button', { name: 'Review changes' })).toHaveCount(0)
})

test('Bot Info summarizes server access, refreshes on return and stays readable without the Bot pane', async ({
  hq: { page, resize, server },
}) => {
  const hermes = server.profiles.find((p) => p.name === 'default')!
  hermes.ui_meta['hermes-bots'].color = '#8860ea'
  hermes.ui_meta['hq-bot'].shape = 'square'
  hermes.model = 'claude-sonnet-5'
  hermes.provider = 'anthropic'
  const entries = [
    { name: 'Calendar', enabled: false },
    { name: 'Design library', enabled: true },
    { name: 'Files', enabled: false },
    { name: 'Notebook', enabled: true },
    { name: 'Project archive', enabled: false },
    { name: 'Team directory', enabled: false },
  ]
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const result = answer(profile, method, params)
    if (method === 'profiles.describe' && params.name === 'default')
      return { ...(result as object), mcp_servers: entries }
    return result
  }
  await resize(1536, 790)
  await page.reload()
  await page.getByTitle('Hermes', { exact: true }).click()
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const info = page.getByRole('main', { name: 'Bot Info' })
  await page.locator('.compact-toggle').click()
  await expect(page.locator('.sidebar')).toBeHidden()
  await expect(info.getByText('@default')).toBeVisible()
  await expect(info.locator('.manage-toolbar').getByRole('button', { name: 'Share' })).toHaveCount(0)
  await expect(info.getByText('1 enabled')).toBeVisible()
  const portrait = info.getByRole('button', { name: 'Edit Bot' })
  const tabs = info.getByRole('tablist')
  const heading = info.getByRole('tab', { name: 'Brain' })
  const settings = info.getByRole('tab', { name: 'Profile & connections' })
  const access = info.locator('summary')
  const screenshot = async (name: string) => {
    await page.mouse.move(370, 37)
    await page.screenshot({
      path: 'test-results/bot-info-' + name + '.png',
      scale: 'css',
      animations: 'disabled',
    })
  }
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await resize(1536, 790)
    await heading.click()
    const face = await portrait.boundingBox()
    expect(face!.x + face!.width).toBeLessThan((await tabs.boundingBox())!.x)
    await screenshot('brain-' + colorScheme)
    await settings.click()
    await expect(access).toContainText('2 of 6 enabled')
    await expect(info.getByText('Calendar')).toBeHidden()
    await screenshot('settings-' + colorScheme)
    await access.press('Enter')
    await expect(info.locator('.server-line').first()).toHaveText('Design libraryEnabled')
    await expect(info.getByText('Calendar')).toBeVisible()
    await screenshot('servers-' + colorScheme)
    await access.press('Space')
    await expect(info.getByText('Calendar')).toBeHidden()
    await resize(520, 500)
    expect(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const compact = await portrait.boundingBox()
    expect(compact!.y + compact!.height).toBeLessThan((await tabs.boundingBox())!.y)
    await screenshot('compact-' + colorScheme)
    await access.press('Enter')
    await expect(info.getByText('Calendar')).toBeVisible()
    expect(await info.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await access.press('Space')
  }
  await info.getByRole('button', { name: 'Tools & permissions' }).click()
  await expect(page.getByRole('switch', { name: 'Use Calendar' })).toBeAttached()
  entries[0].enabled = true
  await page.keyboard.press('Escape')
  await expect(access).toContainText('3 of 6 enabled')
  await info.getByRole('button', { name: 'Connect apps' }).click()
  await expect(page.locator('[data-app="nous-gmail"]')).toBeVisible()
  entries.splice(0)
  await page.keyboard.press('Escape')
  await expect(info.getByText('No servers configured')).toBeVisible()
  await expect(access).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'profiles.configure')).toHaveLength(0)
})
