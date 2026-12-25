import { test, expect, jasper } from './support/fixture'

test('General backup previews migrated pins, cancels safely and applies only chosen local settings', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.locator('#composer').fill('Keep this draft')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Settings navigation' }).click()
  await settings.getByRole('button', { name: 'Backup & recovery' }).click()
  await settings
    .locator('.settings-body')
    .getByRole('button', { name: /^Back up appearance/ })
    .click()
  const backup = page.getByRole('dialog', { name: 'Backup', exact: true })
  const choose = async (text: string) =>
    backup
      .locator('input[type=file]')
      .setInputFiles({ name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  await choose('{"format":"other"}')
  await expect(backup.getByRole('alert')).toContainText('unsupported')
  const data = JSON.stringify({
    format: 'hq-bot.preferences',
    version: 1,
    preferences: {
      workspacePins: ['pinned', 'kanban', 'favorites', 'unavailable'],
      theme: 'light',
      toolLayout: 'header',
      keepSteps: false,
      notifications: false,
    },
  })
  await choose(data)
  await expect(backup).toContainText('Tiles, Kanban')
  await expect(backup).toContainText('Favorites')
  await backup.getByRole('button', { name: 'Cancel' }).press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await choose(data)
  await backup.getByRole('switch', { name: 'Pinned destinations' }).click()
  await backup.getByRole('button', { name: 'Apply selected' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await settings.getByRole('button', { name: 'Settings navigation' }).click()
  await settings.getByRole('button', { name: 'Chat & browser', exact: true }).click()
  await expect(settings.getByLabel('Live tool calls')).toHaveValue('header')
  await expect(settings.getByRole('switch', { name: 'Show completed tool summaries' })).toHaveAttribute(
    'aria-checked',
    'false',
  )
  await settings.getByRole('button', { name: 'Settings navigation' }).click()
  await settings.getByRole('button', { name: 'Backup & recovery' }).click()
  await settings
    .locator('.settings-body')
    .getByRole('button', { name: /^Back up appearance/ })
    .click()
  await backup.getByRole('button', { name: 'Reset local settings' }).click()
  await backup.getByRole('button', { name: 'Reset selected' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await settings.getByRole('button', { name: 'Close dialog' }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  await expect(page.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true })).toBeVisible()
})

test('older Mac pin lists restore after a full quit without importing account state', async ({
  hq: { page, relaunch },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('Draft on this Mac')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Backup & recovery' }).click()
  await settings.locator('.settings-body').getByRole('button', { name: /^Back up appearance/ }).click()
  const backup = page.getByRole('dialog', { name: 'Backup', exact: true })
  const choose = async (text: string) => backup.locator('input[type=file]').setInputFiles({
    name: 'earlier.json', mimeType: 'application/json', buffer: Buffer.from(text),
  })
  for (const invalid of ['{"hqn.tabOrder":[', '{"format":"other","hqn.tabOrder":["jobs"]}']) {
    await choose(invalid)
    await expect(backup.getByRole('alert')).toBeVisible()
    await expect(backup.getByRole('button', { name: 'Apply selected' })).toHaveCount(0)
  }
  await choose(JSON.stringify({
    'hqn.tabOrder': ['bots', 'page.pinned', 'kanban', 'favorites', 'more'],
    profile:'another', draft:'foreign', theme:'light', microphone:'other',
  }))
  await expect(backup).toContainText('Tiles, Kanban')
  await backup.getByRole('button', { name: 'Apply selected' }).press('Enter')
  await expect(backup).toHaveCount(0)
  const next = await relaunch()
  await expect(next.page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(next.page.locator('.chat-title')).toContainText('Jasper')
  await expect(next.page.locator('#composer')).toHaveValue('Draft on this Mac')
  const rail = next.page.locator('.place-bar')
  for (const name of ['Tiles','Kanban','Favorites']) {
    await expect(rail.getByRole('button', { name,exact:true })).toBeVisible()
  }
  await expect(rail.getByRole('button',{name:'Jobs',exact:true})).toHaveCount(0)
})

test('a native Mac dictation shortcut is an explicit local import and survives relaunch', async ({ hq: { page, resize } }) => {
  test.skip(process.platform !== 'darwin', 'Key codes from a Mac mean nothing on another computer')
  await jasper(page)
  await resize(1220, 820)
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  const open = () => page.getByRole('button', { name: 'Settings', exact: true }).click()
  await open()
  await settings.getByRole('button', { name: 'Backup & recovery' }).click()
  await settings.getByRole('button', { name: /^Back up appearance/ }).click()
  const backup = page.getByRole('dialog', { name: 'Backup', exact: true })
  await backup.locator('input[type=file]').setInputFiles({
    name: 'native.json', mimeType: 'application/json', buffer: Buffer.from('{"hqn.dictationShortcut":"1310720:k"}'),
  })
  const toggle = backup.getByRole('switch', { name: 'Dictation shortcut' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(backup).toContainText('⌃ ⌘ K')
  const apply = backup.getByRole('button', { name: 'Apply selected' })
  await expect(apply).toBeDisabled()
  await toggle.press('Space')
  await apply.click()
  await expect(backup).toHaveCount(0)
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await expect(settings.getByLabel('Dictation shortcut', { exact: true })).toHaveValue('1310720:k')
  await page.keyboard.press('Escape')
  await page.reload()
  await jasper(page)
  await open()
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await expect(settings.getByLabel('Dictation shortcut', { exact: true })).toHaveValue('1310720:k')
})
