import { expect, jasper, test } from './support/fixture'

test('local pictures follow and detach, Soft Cards and resets preserve the draft', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  const composer = page.locator('#composer')
  await composer.fill('Blue sample')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await dialog.getByRole('button', { name: 'Settings navigation' }).click()
  await dialog.getByRole('navigation').getByRole('button', { name: 'Appearance', exact: true }).click()
  const root = page.locator('html')
  const app = dialog
    .locator('.section')
    .filter({ has: page.getByRole('radiogroup', { name: 'App background' }) })
  await app.locator('input[type=file]').setInputFiles('assets/dock/Halo-light.png')
  await expect(root).toHaveAttribute('data-app-background', 'photo')
  await expect(root).toHaveAttribute('data-chat-background', 'photo')
  await expect
    .poll(() => app.locator('.wall-preview').evaluate((el) => getComputedStyle(el).backgroundImage))
    .toContain('blob:')
  for (const style of ['off', 'tinted', 'glass', 'solid']) {
    await app.getByLabel('Soft Cards').selectOption(style)
    await expect(root).toHaveAttribute('data-soft-cards', style)
  }
  await dialog.getByLabel('Dim chat background').press('ArrowRight')
  await expect(dialog.getByLabel('Dim chat background')).toHaveValue('31')
  const chat = dialog.getByRole('radiogroup', { name: 'Chat background' })
  await chat.getByRole('radio', { name: 'Grid' }).check()
  await expect(root).toHaveAttribute('data-chat-background', 'grid')
  await dialog.getByRole('switch', { name: 'Use App Background' }).click()
  await expect(root).toHaveAttribute('data-chat-background', 'photo')
  await dialog.getByRole('button', { name: 'Reset chat appearance', exact: true }).click()
  await expect(root).toHaveAttribute('data-chat-background', 'plain')
  await expect(root).toHaveAttribute('data-app-background', 'photo')
  await dialog.getByLabel('Chats under Bots', { exact: true }).selectOption('active')
  await dialog.getByRole('button', { name: 'Reset interface and chat appearance' }).click()
  await expect(dialog.getByLabel('Chats under Bots', { exact: true })).toHaveValue('off')
  await expect(root).toHaveAttribute('data-app-background', 'plain')
  await expect(root).toHaveAttribute('data-soft-cards', 'off')
  await page.keyboard.press('Escape')
  await expect(composer).toHaveValue('Blue sample')
})

test('the Bot menu and search open the same face editor without changing the conversation', async ({
  hq: { page },
}) => {
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep this draft')
  await page.locator('.bot-button[data-profile="jasper"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit Face', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit Face' })
  await expect(editor.getByRole('group', { name: 'Face theme' })).toBeVisible()
  await expect(editor.getByLabel('Bot name')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Edit Face')
  await search.press('Enter')
  await expect(editor).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(composer).toHaveValue('Keep this draft')
})
