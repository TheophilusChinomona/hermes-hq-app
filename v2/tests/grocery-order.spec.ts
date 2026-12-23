import { expect, jasper, test } from './support/fixture'
import { groceryArgs } from './support/grocery'

const placed = (row_id = 921) => ({
  role: 'tool', row_id, name: 'order_card', tool_call_id: 'grocery-' + row_id,
  timestamp: Date.now() / 1000, args: structuredClone(groceryArgs), text: '{"ok":true}',
})

test('a grocery order lists every item by recipe and pays only after a second action', async ({ hq: { server, page, resize } }, info) => {
  server.threads.get('jasper-main')!.push(placed())
  await jasper(page)
  await resize(900, 980)
  const card = page.locator('.result-card.order')
  await expect(card).toContainText('32 items')
  await expect(card.locator('.grocery-total')).toHaveText('Estimated total$189.35')
  await expect(card.getByText('Salsa')).toBeVisible()
  await expect(card.getByText('Pantry item 22')).toBeHidden()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await card.screenshot({ path: info.outputPath('grocery-' + colorScheme + '.png') })
  }
  await card.locator('summary', { hasText: 'My usual' }).click()
  await expect(card.getByText('Pantry item 22')).toBeVisible()
  await card.getByRole('button', { name: 'Approve about $189.35' }).click()
  const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
  expect(sends()).toHaveLength(0)
  await expect(card.getByRole('button', { name: 'One more Black beans' })).toHaveCount(0)
  await card.locator('form').getByRole('button', { name: 'Approve about $189.35' }).click()
  await expect(card.locator('.result-receipt')).toHaveText('Approve about $189.35')
  expect(sends()).toHaveLength(1)
  expect(sends()[0].params.text).toContain('exactly this estimated total')
})

test('changing a quantity replaces Pay until the Bot returns a new total', async ({ hq: { server, page, resize } }, info) => {
  server.threads.get('jasper-main')!.push(placed())
  await jasper(page)
  await resize(520, 900)
  const card = page.locator('.result-card.order')
  await card.getByRole('button', { name: 'One more Black beans' }).click()
  await card.getByRole('button', { name: 'Remove Tortillas' }).press('Enter')
  await expect(card.getByRole('button', { name: /Approve/ })).toHaveCount(0)
  await expect(card).toContainText('Will be removed')
  await expect(card).toContainText('get a new total')
  await card.screenshot({ path: info.outputPath('grocery-changed.png') })
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await card.getByRole('button', { name: 'Undo changes' }).click()
  await expect(card.getByRole('button', { name: /Approve about/ })).toBeVisible()
  await card.getByRole('button', { name: 'One more Black beans' }).click()
  await card.getByRole('button', { name: 'Update cart' }).click()
  await expect(card.locator('.result-receipt')).toHaveText('Cart changes sent')
  await expect(card.getByRole('button', { name: 'One more Black beans' })).toHaveCount(0)
  const sent = server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.text)
  expect(sent).toEqual([expect.stringMatching(/: cancel\]\nDon't place this order yet[\s\S]*- Black beans \(15 oz can\): 2 instead of 1$/)])
})
