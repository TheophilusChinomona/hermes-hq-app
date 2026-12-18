import { test, expect, jasper } from './support/fixture'

test('the Bot bubble follows model changes, work and the model selected for this chat', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const title = page.getByRole('button', { name: /^Jasper .*View conversation details$/ })
  const label = title.locator('.chat-model')
  const model = 'gpt-5.3-codex'
  await expect(label).toHaveText('Studio')
  server.send('jasper', 'jasper-main', 'session.info', { model, provider: 'openai-codex' })
  await expect(label).toHaveText('GPT 5.3 Codex')
  await expect(title).toHaveAccessibleName('Jasper GPT 5.3 Codex View conversation details')
  await expect(title).toHaveAccessibleDescription('Model · ' + model)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const mark = title.locator('.mark-' + colorScheme)
    await expect(mark).toBeVisible()
    await expect(mark).toHaveJSProperty('naturalWidth', 24)
    await title.screenshot({ path: 'test-results/model-pill-' + colorScheme + '.png', scale: 'css' })
  }
  await title.press('Enter')
  await expect(title).toHaveAttribute('aria-expanded', 'false')
  await title.press('Space')
  await expect(title).toHaveAttribute('aria-expanded', 'true')

  server.send('jasper', 'jasper-main', 'session.info', { running: true })
  await expect(page.locator('.working-indicator')).toContainText('Jasper is thinking…')
  await expect(title.locator('.chat-subtitle')).toHaveText('GPT 5.3 Codex')
  await expect(title).toHaveAccessibleName('Jasper GPT 5.3 Codex View conversation details')
  server.send('jasper', 'jasper-main', 'session.info', { running: false })
  await expect(label).toHaveText('GPT 5.3 Codex')
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Model' }).click()
  await page.getByRole('button', { name: 'review', exact: true }).click()
  await page.getByRole('button', { name: 'Use model' }).click()
  await expect(label).toHaveText('Review')
  server.send('jasper', 'jasper-main', 'session.info', { model: 'claude-opus-4-6', provider: 'anthropic' })
  await page.getByRole('button', { name: 'Use profile model' }).click()
  await expect(label).toHaveText('Opus 4.6')
  await expect(title.locator('img')).toHaveCount(1)
})

test('side chats identify the owner and fit long labels at the smallest size', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const id = 'jasper-planning'
  const name = 'Review plans for the new design studio and art department'
  server.threads.set(id, [{ role: 'assistant', text: 'A long project', row_id: 902 }])
  server.titles.set(id, name)
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: /Review plans/ })
    .click()
  const title = page.locator('.chat-title')
  await expect(title.locator('.chat-name')).toHaveText(name)
  await expect(title.locator('.chat-owner')).toHaveText('Jasper')
  server.send('jasper', id, 'session.info', { model: 'longcustommodel'.repeat(8), provider: 'local' })
  await expect(title.locator('.chat-model')).toContainText('Longcustommodel')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(title).toBeVisible()
  const bounds = await title.boundingBox()
  const back = await page.getByRole('button', { name: 'Back to Jasper' }).boundingBox()
  const actions = await page.locator('.chat-header .head-right').boundingBox()
  expect(bounds!.x).toBeGreaterThan(back!.x + back!.width)
  expect(bounds!.x + bounds!.width).toBeLessThan(actions!.x)
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.locator('.chat-header').screenshot({ path: 'test-results/model-pill-small.png', scale: 'css' })
})
