import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

type Call = (event: unknown, key: string, payload: unknown) => unknown
const picture = 'https://pictures.example.com/'

test('Product, hotel and order cards show photos that open full size', async ({
  hq: { app, page, server, resize },
}, info) => {
  // Test homes never read the web, so main answers with a drawn picture for each address.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Call> })._invokeHandlers
    const real = handlers.get('hq:call')!
    const asked: unknown[] = []
    Object.assign(globalThis, { asked })
    handlers.set('hq:call', (event, key, payload) => {
      if (key !== 'cardPhoto') return real(event, key, payload)
      const { urls, pages } = payload as { urls: string[]; pages: string[] }
      asked.push(payload)
      const url = urls[0] ?? (pages.length ? 'https://pictures.example.com/found' : '')
      if (!url || url.endsWith('missing')) return {}
      const hue = [...url].reduce((n, c) => n + c.charCodeAt(0) * 37, 0) % 360
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="hsl(${hue} 45% 60%)"/><circle cx="240" cy="180" r="90" fill="hsl(${hue} 45% 85%)"/></svg>`
      return { url, data: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') }
    })
  })
  const row = (name: string, args: object, row_id: number) =>
    server.threads
      .get('jasper-main')!
      .push({
        role: 'tool',
        name,
        args,
        row_id,
        tool_call_id: 'photo-' + row_id,
        text: '{"ok":true}',
        timestamp: Date.now() / 1000,
      })
  row(
    'show_products',
    {
      currency: 'USD',
      products: [
        {
          title: 'Reed notebook',
          store: 'Paper Shop',
          price: 28,
          stock: 'in',
          badge: 'Best value',
          url: 'https://example.com/notebook',
          images: [picture + 'a', picture + 'b', picture + 'c'],
          why: ['Lies flat'],
          specs: [{ label: 'Paper', value: '90 gsm' }],
        },
        {
          title: 'Pond notebook',
          store: 'Paper Shop',
          price: 19,
          url: 'https://example.com/pond',
          image: picture + 'missing',
        },
      ],
    },
    951,
  )
  row(
    'show_hotels',
    { hotels: [{ name: 'Harbor House', price: 180, currency: 'USD', url: 'https://example.com/harbor' }] },
    952,
  )
  row(
    'order_card',
    {
      store: 'Paper Shop',
      currency: 'USD',
      total: 28,
      items: [{ title: 'Reed notebook', qty: 1, price: 28, url: 'https://example.com/notebook' }],
    },
    953,
  )
  await jasper(page)
  await resize(900, 800)

  const rows = page.locator('.offer-row')
  await expect(rows).toHaveText([/Reed notebook/, /Pond notebook/])
  await expect(rows.first().locator('img')).toBeVisible()
  await page.screenshot({ path: info.outputPath('offers.png') })
  await rows.first().click()
  const notebook = page.locator('.offer-page .result-card')
  const lead = notebook.getByRole('button', { name: 'Photos of Reed notebook', exact: true })
  await lead.scrollIntoViewIfNeeded()
  await expect(lead.locator('img')).toBeVisible()
  await expect(notebook).toContainText('Best value')
  await page.screenshot({ path: info.outputPath('cards.png') })
  await lead.click()
  const gallery = page.locator('.photo-gallery')
  await expect(gallery).toContainText('1 of 3')
  await expect(gallery.getByRole('img', { name: 'Reed notebook 1' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(gallery).toContainText('2 of 3')
  await gallery.getByRole('button', { name: 'Next photo' }).click()
  await expect(gallery).toContainText('3 of 3')
  await expect(gallery.getByRole('button', { name: 'Next photo' })).toBeDisabled()
  // The button is off at the last photo, and the arrow keys still work.
  await page.keyboard.press('ArrowLeft')
  await expect(gallery).toContainText('2 of 3')
  await gallery.getByRole('button', { name: 'View photo 1 of 3' }).click()
  await expect(gallery).toContainText('1 of 3')
  await expect(gallery.getByRole('img', { name: 'Reed notebook 1' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('gallery.png') })
  await gallery.locator('.photo-stage').dblclick()
  await expect(gallery.locator('.photo-stage')).toHaveAttribute('data-zoom', 'true')
  await page.keyboard.press('Escape')
  await expect(page.locator('.photo-gallery')).toHaveCount(0)
  await expect(notebook).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(notebook).toHaveCount(0)

  // No photo given: the hotel's own page supplies one. A photo that fails leaves a plain tile.
  const hotel = page.locator('.result-card').filter({ hasText: 'Harbor House' }).last()
  await hotel.scrollIntoViewIfNeeded()
  await expect(hotel.getByRole('button', { name: 'Photos of Harbor House' }).locator('img')).toBeVisible()
  await rows.last().click()
  const pond = page.locator('.offer-page .result-card').filter({ hasText: 'Pond notebook' })
  await expect(pond.getByRole('button', { name: 'No photo', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')

  const order = page.locator('.result-card.order')
  await order.locator('.result-item').click()
  const item = page.getByRole('dialog', { name: 'Reed notebook' })
  await expect(item.locator('.product-hero img')).toBeVisible()
  for (const text of ['$28', 'Why It Fits', 'Lies flat', 'Where to Buy', '90 gsm'])
    await expect(item).toContainText(text)
  await page.screenshot({ path: info.outputPath('order-item.png') })
  await item.locator('.product-hero').click()
  await expect(page.getByRole('dialog', { name: 'Reed notebook' }).last()).toContainText('1 of 3')
  const asked = await app.evaluate(
    () => (globalThis as unknown as { asked: { urls: string[]; pages: string[] }[] }).asked,
  )
  expect(asked.some((q) => !q.urls.length && q.pages.includes('https://example.com/harbor'))).toBe(true)
})

test('Right-clicking a text field opens the computer’s text menu', async ({ hq: { app, page } }) => {
  test.skip(process.platform === 'linux')
  await jasper(page)
  await app.evaluate(({ Menu }) => {
    const real = Menu.buildFromTemplate
    Menu.buildFromTemplate = (template) => {
      Object.assign(globalThis, { fieldLabels: template.map((item) => item.label ?? '-') })
      const menu = real.call(Menu, template)
      menu.popup = () => {}
      return menu
    }
  })
  const labels = () =>
    app.evaluate(() => (globalThis as unknown as { fieldLabels?: string[] }).fieldLabels ?? [])
  const composer = page.locator('#composer')
  await composer.fill('Paper proofs')
  await composer.press('ControlOrMeta+a')
  await composer.click({ button: 'right' })
  await expect
    .poll(labels)
    .toEqual(expect.arrayContaining(['Cut', 'Copy', 'Paste', 'Select All', ...(process.platform === 'darwin' ? ['Services'] : [])]))
})

test('An OpenClaw side chat is deleted from the Chat menu after a confirmation', async ({ hq }, info) => {
  test.slow()
  const studio = await gateway(false)
  const side = 'agent:main:studio'
  try {
    const list = studio.methods['sessions.list']
    let gone = false
    const updatedAt = Date.now() - 60000
    Object.assign(studio.methods, {
      'sessions.list': (p: Record<string, unknown>) => ({
        sessions: (list(p) as { sessions: { key: string }[] }).sessions
          .filter((s) => !gone || s.key !== side)
          .map((s) => ({ ...s, updatedAt })),
      }),
      'sessions.delete': () => {
        gone = true
        return { ok: true, deleted: true }
      },
    })
    const page = await openStudio(hq, studio, true)
    await toolbox(page).click('Sessions')
    await page
      .getByRole('main', { name: 'Sessions' })
      .getByText('Studio notes', { exact: true })
      .first()
      .click()
    await expect(page.locator('.chat-title')).toContainText('Studio notes')
    const erase = () =>
      hq.app.evaluate(({ Menu, BrowserWindow }) => {
        const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
          for (const item of items) {
            if (item.label === 'Delete Chat…') return item
            const inner = item.submenu && find(item.submenu.items)
            if (inner) return inner
          }
        }
        const item = find(Menu.getApplicationMenu()!.items)!
        const window =
          BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('Print shop')) ??
          BrowserWindow.getFocusedWindow()
        item.click(undefined, window, window?.webContents)
        return item.accelerator
      })
    await page.locator('.chat-title').click()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    expect(await erase()).toBe('CmdOrCtrl+Backspace')
    const dialog = page.getByRole('dialog', { name: 'Delete chat?' })
    await expect(dialog).toContainText('You can’t undo this.')
    await page.screenshot({ path: info.outputPath('delete.png') })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(studio.calls.some((c) => c.method === 'sessions.delete')).toBe(false)
    await erase()
    await dialog.getByRole('button', { name: 'Delete chat', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(() => studio.calls.filter((c) => c.method === 'sessions.delete').map((c) => c.params.key))
      .toEqual([side])
    await expect(page.locator('.chat-title')).toContainText('Nova')
  } finally {
    studio.close()
  }
})

test('A card the OpenClaw bot shows can be answered, and stays answered', async ({ hq }, info) => {
  test.slow()
  const studio = await gateway(false)
  try {
    studio.messages.push(
      {
        id: 'made',
        role: 'assistant',
        timestamp: Date.now() - 40000,
        content: [
          {
            type: 'toolCall',
            id: 'call-1',
            name: 'ask_to_act',
            arguments: { question: 'Reorder paper?', choices: ['Reorder', 'Wait'] },
          },
        ],
      },
      {
        id: 'result',
        role: 'toolResult',
        timestamp: Date.now() - 39000,
        toolCallId: 'call-1',
        toolName: 'ask_to_act',
        content: [{ type: 'text', text: '{"ok":true}' }],
      },
      {
        id: 'after',
        role: 'assistant',
        timestamp: Date.now() - 38000,
        content: [{ type: 'text', text: 'Which one?' }],
      },
    )
    const page = await openStudio(hq, studio, true, { title: 'Nova', message: 'Which one?' })
    const card = page.locator('.result-card').filter({ hasText: 'Reorder paper?' })
    await page.screenshot({ path: info.outputPath('card.png') })
    await card.getByRole('button', { name: 'Reorder', exact: true }).click()
    await card.getByRole('button', { name: 'Confirm choice' }).click()
    const sends = () => studio.calls.filter((c) => c.method === 'chat.send')
    await expect.poll(() => sends().length).toBe(1)
    expect(String(sends()[0].params.message)).toContain('[Hermes HQ ')
    await expect(card.getByRole('button', { name: 'Wait', exact: true })).toHaveCount(0)
    await expect(page.getByText('[Hermes HQ', { exact: false })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('answered.png') })
  } finally {
    studio.close()
  }
})
