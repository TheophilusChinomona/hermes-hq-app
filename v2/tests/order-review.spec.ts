import { expect, jasper, test } from './support/fixture'

const order = () => ({
  role: 'tool',
  row_id: 889,
  name: 'order_card',
  tool_call_id: 'studio-order',
  timestamp: Date.now() / 1000,
  args: {
    store: 'Fictional paper studio',
    total: 32,
    items: [
      {
        title: 'Paper',
        qty: 2,
        price: 36,
        options: [
          { name: 'Color', value: 'Teal' },
          { name: 'Size', value: 'A4' },
        ],
        url: 'https://studio.example/paper',
      },
    ],
    charges: [{ label: 'Discount', amount: -4 }],
    currency: 'USD',
    approve_url: 'https://app.link.com/activity/approve/fictional_1',
  },
  text: '{"ok":true}',
})

test('order review waits for a second action and a delivered request before the verified service handoff', async ({
  hq: { app, server, page, resize },
}, info) => {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url) => {
      opened.push(url)
    }
  })
  const opened = () => app.evaluate(() => (globalThis as any).opened)
  const placed = order()
  server.threads.get('jasper-main')!.push(placed)
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const card = page.locator('.result-card.order')
  await expect(card).toContainText('Color · Teal, Size · A4')
  await expect(card).toContainText('Discount · −$4.00')
  await card.getByText('Item details (1)').press('Enter')
  await expect(card.getByRole('button', { name: 'Paper · studio.example' })).toBeVisible()
  await card.getByRole('button', { name: 'Approve in Link' }).press('Enter')
  const request = card.getByRole('button', { name: 'Request approval', exact: true })
  await expect(request).toBeVisible()
  await request.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('order.png') })
  const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
  expect(sends()).toHaveLength(0)
  expect(await opened()).toEqual([])
  await request.press('Enter')
  const go = card.getByRole('button', { name: /Continue at app.link.com/ })
  await expect(go).toBeEnabled()
  expect(sends()).toHaveLength(1)
  expect(sends()[0].params.text).toContain('I will review it there.')
  expect(sends()[0].params.text).not.toContain('fictional_1')
  expect(await opened()).toEqual([])
  await go.click()
  await expect.poll(opened).toEqual([placed.args.approve_url])
  placed.args.approve_url = 'https://app.link.com/activity/approve/fictional_2'
  await go.click()
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(await opened()).toEqual(['https://app.link.com/activity/approve/fictional_1'])
  expect(sends()).toHaveLength(1)
})

test('a changed total blocks approval and cancellation never opens a service', async ({
  hq: { app, page, server },
}) => {
  const placed = order()
  await app.evaluate(({ shell }) => {
    shell.openExternal = async () => {
      process.env.HQ_ORDER_VISITED = '1'
    }
  })
  server.threads.get('jasper-main')!.push(placed)
  await jasper(page)
  const card = page.locator('.result-card.order')
  await card.getByRole('button', { name: 'Approve in Link' }).click()
  placed.args.total = 42
  await card.getByRole('button', { name: 'Request approval', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
  await page.reload()
  await expect(card).toContainText('$42.00')
  await expect(card).toContainText('don’t match the total')
  await expect(card.getByRole('button', { name: /Approve/ })).toHaveCount(0)
  await card.getByRole('button', { name: 'Cancel order' }).click()
  await card.getByRole('button', { name: 'Cancel order', exact: true }).click()
  await expect(card.locator('.result-receipt')).toHaveText('Cancel the order')
  expect(server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.text)).toEqual([
    expect.stringContaining('Nothing should be charged.'),
  ])
  expect(await app.evaluate(() => process.env.HQ_ORDER_VISITED)).toBeUndefined()
})

test('an interrupted PayPal return resumes the same review, never a rewritten URL or a second request', async ({
  hq: { app, page, server, resize },
}, info) => {
  const opened = await app.evaluateHandle(({ shell }) => {
    const launches: string[] = []
    let fail = true
    shell.openExternal = async (url) => {
      if (fail) {
        fail = false
        throw Error('Simulated interruption at ' + url)
      }
      launches.push(url)
    }
    return launches
  })
  const placed = order()
  placed.args.approve_url = 'https://www.paypal.com/checkoutnow?token=mock-private'
  server.threads.get('jasper-main')!.push(placed)
  await jasper(page)
  await resize(1440, 900)
  const card = page.locator('.result-card.order')
  const sends = () => server.calls.filter(c => c.method === 'prompt.submit')
  await card.getByRole('button', { name: 'Approve in PayPal' }).press('Enter')
  await expect(card.locator('form')).toContainText('$32.00')
  await expect(card.locator('form')).toContainText('www.paypal.com/checkoutnow')
  await expect(card.locator('form')).not.toContainText('mock-private')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await card.screenshot({ path: info.outputPath('paypal-' + colorScheme + '.png'), scale: 'css' })
  }
  expect(sends()).toHaveLength(0)
  await card.getByRole('button', { name: 'Request approval', exact: true }).evaluate((el: HTMLButtonElement) => {
    el.click()
    el.click()
  })
  const go = card.getByRole('button', { name: /Continue at www.paypal.com/ })
  await expect(go).toBeEnabled()
  expect(sends()).toHaveLength(1)
  expect(sends()[0].params.text).not.toMatch(/mock-private|Place this order now/)
  await go.press('Enter')
  await expect(card.getByRole('alert')).toContainText('Could not open')
  await expect(card.getByRole('alert')).not.toContainText('mock-private')
  expect(await opened.jsonValue()).toEqual([])
  await page.reload()
  await expect(go).toBeEnabled()
  expect(await opened.jsonValue()).toEqual([])
  await go.evaluate((el: HTMLButtonElement) => { el.click(); el.click() })
  await expect.poll(() => opened.jsonValue()).toEqual([placed.args.approve_url])
  await expect(card.getByRole('status')).toContainText('does not confirm payment')
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('mock-private')
  placed.args.approve_url = 'https://www.paypal.com/checkoutnow?token=mock-replaced'
  await page.reload()
  await expect(card.locator('.result-receipt')).toContainText('Sent to PayPal for approval')
  await go.press('Enter')
  await expect(card.getByRole('alert')).toContainText('verify the original approval')
  expect(await opened.jsonValue()).toEqual(['https://www.paypal.com/checkoutnow?token=mock-private'])
  expect(sends()).toHaveLength(1)
  await opened.dispose()
})

test('an unanswered quote lapses while open and a later occurrence starts with its own decision', async ({
  hq: { server, page },
}) => {
  const placed = order()
  const rows = server.threads.get('jasper-main')!
  await page.clock.install({ time: Date.now() })
  placed.timestamp -= 86400 - 75
  rows.push(placed)
  await jasper(page)
  const first = page.locator('.result-card.order').first()
  await first.getByRole('button', { name: 'Approve in Link' }).press('Enter')
  await page.clock.fastForward(76000)
  await expect(first.locator('.result-receipt')).toContainText('Expired')
  await expect(first.getByRole('button', { name: 'Approve in Link' })).toBeDisabled()
  placed.timestamp -= 76
  rows.push({ ...order(), row_id: 890, tool_call_id: 'fresh-order' })
  await page.reload()
  await expect(first.locator('.result-receipt')).toContainText('Expired')
  const fresh = page.locator('.result-card.order').last()
  await expect(fresh.getByRole('button', { name: 'Cancel order' })).toBeEnabled()
  expect(server.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(0)
})
