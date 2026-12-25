import { expect, jasper, test } from './support/fixture'
import { groceryArgs } from './support/grocery'
import { settingsButton } from './support/settings-gateway'

// The same app the Microsoft Store installs, seen on any computer.
test.beforeAll(() => { process.env.HQ_STORE_APP = '1' })
test.afterAll(() => { delete process.env.HQ_STORE_APP })

test('the Microsoft Store version leaves out payments and can report a reply', async ({ hq: { app, server, page, resize } }, info) => {
  const opened = await app.evaluateHandle(({ shell }) => {
    const urls: string[] = []
    shell.openExternal = async (url) => { urls.push(url) }
    return urls
  })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, q) =>
    method === 'vault.list'
      ? { items: ['payment', 'login'].map((kind) => ({ id: kind, label: 'Sample ' + kind, kind, backend: 'local' })) }
      : method === 'vault.sources' ? { sources: [] } : answer(profile, method, q)
  server.threads.get('jasper-main')!.push({
    role: 'tool', row_id: 772, name: 'order_card', tool_call_id: 'studio-order',
    timestamp: Date.now() / 1000, args: structuredClone(groceryArgs), text: '{"ok":true}',
  })
  await jasper(page)
  await resize(520, 720)

  const order = page.locator('.result-card.order')
  await order.scrollIntoViewIfNeeded()
  await expect(order.getByRole('button', { name: 'Cancel order' })).toBeEnabled()
  await expect(order.getByRole('button', { name: /Approve/ })).toHaveCount(0)
  await expect(order).toContainText('Payments aren’t available in the Microsoft Store version of HQ.')
  await page.screenshot({ path: info.outputPath('store-order.png') })

  const reply = page.locator('.message.assistant .markdown').first()
  await reply.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Report Reply…' }).click()
  const report = page.getByRole('dialog', { name: 'Report Reply' })
  await expect(report).toContainText('Nothing is sent until you send it there.')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await page.screenshot({ path: info.outputPath('store-report-' + colorScheme + '.png') })
  }
  await report.getByRole('button', { name: 'Copy and Open Support' }).click()
  await expect(report).toHaveCount(0)
  expect(await opened.jsonValue()).toEqual(['https://gethermeshq.com/support'])

  await resize(1440, 900)
  await settingsButton(page, 'Settings').click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settingsButton(page, 'Vault & keys').click()
  await expect(dialog).toContainText('Sample login')
  await expect(dialog).not.toContainText('Sample payment')
  await expect(dialog).not.toContainText('Shopping & payments')
  await page.screenshot({ path: info.outputPath('store-vault.png') })
  const refused = await page.evaluate(() =>
    window.hq.call('linkWallet', { action: 'status' }).then(() => '', (error: Error) => error.message))
  expect(refused).toContain('Microsoft Store')
})
