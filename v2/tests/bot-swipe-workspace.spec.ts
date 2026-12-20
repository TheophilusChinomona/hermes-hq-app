import { test, expect, jasper } from './support/fixture'

test('swiping another Bot opens its saved and live chats without switching or losing a draft', async ({
  hq: { page, server, resize },
}, info) => {
  await resize(1440, 900)
  for (const [id, title] of [
    ['atlas-saved', 'Release checklist'],
    ['atlas-live', 'Flight schedule'],
    ['jasper-private', 'Jasper only'],
  ]) {
    server.threads.set(id, [{ role: 'assistant', text: title + ' ready', row_id: 901 }])
    server.titles.set(id, title)
  }
  server.liveSessions.add('atlas-live')
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep this draft')
  const bot = page.locator('.bot-button[data-profile="atlas"]')
  const history = page.getByRole('dialog', { name: 'Chat history' })
  await bot.hover()
  await page.mouse.wheel(-95, 0)
  await page.mouse.wheel(20, 60)
  await expect(history).toHaveCount(0)
  await bot.hover()
  await page.mouse.wheel(85, 1)
  await expect(history.getByRole('combobox', { name: 'Search chats with Atlas' })).toBeFocused()
  await expect(history).toContainText('Release checklist')
  await expect(history).toContainText('Flight schedule')
  await expect(history).not.toContainText('Jasper only')
  await page.screenshot({ path: info.outputPath('bot-history.png') })
  await history.getByRole('combobox').fill('Flight')
  await expect(history).not.toContainText('Release checklist')
  await expect(history).toContainText('Flight schedule')
  await history.getByRole('button', { name: 'Clear search' }).click()
  await expect(history).toContainText('Release checklist')
  await page.keyboard.press('Escape')
  await expect(history).toHaveCount(0)
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(composer).toHaveValue('Keep this draft')
  await bot.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Chat history', exact: true }).press('Enter')
  await history.getByRole('option', { name: /Release checklist/ }).click()
  await expect(page.locator('.assistant .bubble').last()).toContainText('Release checklist ready')
  await jasper(page)
  await expect(composer).toHaveValue('Keep this draft')
})

test('a later saved page reconciles live chats and identifies background runs', async ({ hq: { page, server } }) => {
  await jasper(page)
  for (let i = 0; i < 52; i++) server.threads.set('atlas-older-' + i, [])
  for (const id of ['atlas-brief', 'atlas-job']) {
    server.threads.set(id, [{ role: 'assistant', text: 'Ready', row_id: 901 }])
    server.titles.set(id, id === 'atlas-brief' ? 'Design brief' : 'Nightly run')
    server.liveSessions.add(id)
  }
  await page.locator('.bot-button[data-profile="atlas"]').hover()
  await page.mouse.wheel(85, 0)
  const history = page.getByRole('dialog', { name: 'Chat history' })
  await expect(history).toContainText('Nightly run')
  server.liveSessions.delete('atlas-brief')
  server.liveSessions.delete('atlas-job')
  server.sessionSources.set('atlas-job', 'cron')
  await history.getByRole('button', { name: 'Load more chats' }).click()
  await expect(history).not.toContainText('Nightly run')
  await expect(history.getByRole('option', { name: /Design brief/ })).toHaveCount(1)
})

test('touch commits on release and leaves short, vertical and cancelled gestures alone', async ({ hq: { page } }) => {
  await jasper(page)
  const bot = page.locator('.bot-button[data-profile="atlas"]')
  const history = page.getByRole('dialog', { name: 'Chat history' })
  const touch = { pointerId: 9, pointerType: 'touch', isPrimary: true, button: 0, clientX: 180, clientY: 200 }
  for (const [x, y] of [[150, 200], [100, 310], [240, 200]]) {
    await bot.dispatchEvent('pointerdown', touch)
    await bot.dispatchEvent('pointerup', { ...touch, clientX: x, clientY: y })
  }
  await bot.dispatchEvent('pointerdown', touch)
  await bot.dispatchEvent('pointercancel', touch)
  await bot.dispatchEvent('pointerup', { ...touch, clientX: 50 })
  await expect(history).toHaveCount(0)
  await bot.dispatchEvent('pointerdown', touch)
  await bot.dispatchEvent('pointerup', { ...touch, clientX: 50 })
  await expect(history.getByRole('combobox', { name: 'Search chats with Atlas' })).toBeVisible()
})
