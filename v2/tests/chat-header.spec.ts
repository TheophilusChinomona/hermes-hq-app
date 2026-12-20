import { expect, jasper, test } from './support/fixture'

test('name a new chat before sending and keep its draft separate from the main chat', async ({
  hq: { page, resize, server },
}) => {
  await jasper(page)
  const prompt = page.locator('#composer')
  const heading = page.locator('.chat-title .chat-name')
  const field = page.getByRole('textbox', { name: 'Chat title' })
  const action = async (name: string) => {
    await page.getByRole('button', { name: 'Chat actions' }).press('Enter')
    await page.getByRole('menuitem', { name: new RegExp('^' + name) }).press('Enter')
  }
  await prompt.fill('Keep in the main chat')
  await action('New chat')
  await prompt.fill('Check samples')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await action('Name chat')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('')
  await field.fill('Bot Chat')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Choose another chat title')
  await field.fill('  Studio review  ')
  await field.press('Enter')
  await expect(heading).toHaveText('Studio review')
  await expect(prompt).toHaveValue('Check samples')
  await page.reload()
  await expect(heading).toHaveText('Studio review')
  await expect(prompt).toHaveValue('Check samples')
  await resize(1440, 900)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await action('Rename chat')
  await expect(field).toHaveValue('Studio review')
  await field.fill('Cancelled edit')
  await field.press('Escape')
  await expect(heading).toHaveText('Studio review')
  const writes = () => server.calls.filter(c => ['session.create', 'session.mutate', 'prompt.submit'].includes(c.method))
  expect(writes()).toHaveLength(0)
  await prompt.press('Enter')
  await expect(page.locator('.chat .assistant .bubble').last()).toContainText('Received Check samples')
  const [create, rename, send] = writes()
  expect(writes().map(c => c.method)).toEqual(['session.create', 'session.mutate', 'prompt.submit'])
  expect(create.params).not.toHaveProperty('title')
  expect(rename.params).toMatchObject({
    operation: 'rename', session_id: send.params.session_id, payload: { title: 'Studio review' },
  })
  expect(server.titles.get(send.params.session_id)).toBe('Studio review')
  expect(send.params.session_id).not.toBe('jasper-main')
  await expect(heading).toHaveText('Studio review')
  await page.getByRole('button', { name: 'Back to Jasper' }).click()
  await expect(prompt).toHaveValue('Keep in the main chat')
  await action('New chat')
  await expect(heading).toHaveText('New chat')
  await expect(prompt).toHaveValue('')
  await action('Name chat')
  await field.fill('Temporary name')
  await field.press('Enter')
  await action('Rename chat')
  await field.fill('')
  await field.press('Enter')
  await expect(heading).toHaveText('New chat')
  expect(writes()).toHaveLength(3)
})

test('renaming to an existing title replaces Hermes internal error with duplicate copy', async ({
  hq: { page, server },
}) => {
  server.threads.set('jasper-notes', [{ row_id: 1, role: 'user', content: 'Previous notes', timestamp: 1 }])
  server.titles.set('jasper-notes', 'Studio notes')
  await jasper(page)
  const heading = page.locator('.chat-title .chat-name')
  const field = page.getByRole('textbox', { name: 'Chat title' })
  await page.getByRole('button', { name: 'Chat actions' }).press('Enter')
  await page.getByRole('menuitem', { name: /^New chat/ }).press('Enter')
  await page.locator('#composer').fill('Check samples')
  await page.getByRole('button', { name: 'Chat actions' }).press('Enter')
  await page.getByRole('menuitem', { name: /^Name chat/ }).press('Enter')
  await field.fill('Studio notes')
  await field.press('Enter')
  await expect(heading).toHaveText('Studio notes')
  await page.locator('#composer').press('Enter')
  await expect(page.getByText(/already in use.*choose another/i).first()).toBeVisible()
  await expect(page.getByText(/^internal error$/i)).toHaveCount(0)
})

test('the three chat controls stay visible at rest and Share opens from Chat actions', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const header = page.locator('.chat-header')
  const controls = header.locator('.head-right').getByRole('button')
  const title = header.locator('.chat-title')
  const names = ['Chat actions', 'Browser', 'Inspector']
  await expect(controls).toHaveCount(names.length)
  await expect(header.getByRole('button', { name: 'Share' })).toHaveCount(0)
  for (const [width, height, suffix] of [
    [1440, 900, ''],
    [520, 500, '-small'],
  ] as const) {
    await resize(width, height)
    await page.mouse.move(8, 400)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(title).toBeInViewport({ ratio: 1 })
      const bounds = (await title.boundingBox())!
      let right = bounds.x + bounds.width
      for (const [index, name] of names.entries()) {
        const button = controls.nth(index)
        await expect(button).toHaveAccessibleName(name)
        await expect(button).toHaveCSS('opacity', '1')
        await expect(button).toBeInViewport({ ratio: 1 })
        const box = (await button.boundingBox())!
        expect(box).toMatchObject({ width: 36, height: 36 })
        expect(box.x).toBeGreaterThanOrEqual(right)
        expect(await button.locator('svg').boundingBox()).toMatchObject({ width: 18, height: 18 })
        right = box.x + box.width
      }
      await header.screenshot({
        path: 'test-results/chat-header-' + colorScheme + suffix + '.png',
        scale: 'css',
      })
    }
  }

  await header.getByRole('button', { name: 'Chat actions' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Share', exact: true }).press('Enter')
  const share = page.getByRole('dialog', { name: 'Share' })
  await expect(share).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(share).toBeHidden()
})

test('Browser and Inspector preserve the previous tab, chat and draft', async ({
  hq: { app, page, resize, server },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const header = page.locator('.chat-header')
  const inspector = header.getByRole('button', { name: 'Inspector' })
  const browser = header.getByRole('button', { name: 'Browser' })
  const details = page.getByRole('complementary', { name: 'Conversation details' })
  const panel = page.getByRole('complementary', { name: 'Browser' })
  const address = panel.getByRole('textbox', { name: 'Address or search' })
  const tools = details.getByRole('tab', { name: 'Tool calls' })
  const prompt = page.locator('#composer')
  const draft = 'Compare these finishes before the review.'
  await prompt.fill(draft)
  await expect(inspector).toHaveAttribute('aria-expanded', 'true')
  await tools.click()
  await inspector.press('Enter')
  await expect(details).toBeHidden()
  await expect(inspector).toHaveAttribute('aria-expanded', 'false')
  await inspector.press('Space')
  await expect(tools).toHaveAttribute('aria-selected', 'true')
  await expect(inspector).toHaveAttribute('aria-expanded', 'true')

  await expect(browser).toHaveAttribute('aria-expanded', 'false')
  await browser.press('Enter')
  await expect(browser).toHaveAttribute('aria-expanded', 'true')
  await expect(address).toBeVisible()
  await expect(prompt).toHaveValue(draft)
  const chatBox = (await page.locator('.chat').boundingBox())!
  expect((await panel.boundingBox())!.x).toBeGreaterThanOrEqual(chatBox.x + chatBox.width)
  await page.mouse.move(8, 400)
  await page.screenshot({ path: 'test-results/chat-browser.png', scale: 'css' })
  await address.press('Escape')
  await expect(panel).toBeHidden()
  await expect(browser).toHaveAttribute('aria-expanded', 'false')
  await expect(tools).toHaveAttribute('aria-selected', 'true')

  await inspector.click()
  await expect(details).toBeHidden()
  const shortcut = await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()!
      .items.flatMap((top) => top.submenu?.items ?? [])
      .find((entry) => /browser/i.test(entry.label) && entry.accelerator)!
    item.click()
    return item.accelerator
  })
  expect(shortcut).toMatch(/^CmdOrCtrl\+(?:Alt|Option)\+B$/i)
  await expect(address).toBeVisible()
  await browser.click()
  await expect(panel).toBeHidden()
  await expect(details).toBeHidden()
  await expect(prompt).toHaveValue(draft)
  expect(server.calls.some((call) => call.method === 'prompt.submit')).toBe(false)
})

test('compact side chats keep Back, the title and Browser reachable', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const id = 'jasper-studio'
  const name = 'Materials for the upcoming Friday afternoon studio review'
  server.threads.set(id, [{ role: 'assistant', text: 'Both samples are here.', row_id: 100 }])
  server.titles.set(id, name)
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: /Materials for/ })
    .click()
  const header = page.locator('.chat-header')
  const title = header.locator('.chat-title')
  await expect(title.locator('.chat-name')).toHaveText(name)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const back = header.getByRole('button', { name: 'Back to Jasper' })
  await expect(page.getByRole('button', { name: 'Show sidebar', exact: true })).toBeVisible()
  await expect(page.locator('.inspector')).toBeHidden()
  const left = (await back.boundingBox())!
  const center = (await title.boundingBox())!
  const right = (await header.locator('.head-right').boundingBox())!
  expect(center.x).toBeGreaterThan(left.x + left.width)
  expect(center.x + center.width).toBeLessThan(right.x)
  await expect(title.locator('.chat-owner')).toBeVisible()
  await expect(title.locator('.chat-model')).toBeVisible()
  await header.getByRole('button', { name: 'Browser' }).press('Enter')
  const panel = page.getByRole('complementary', { name: 'Browser' })
  await expect(panel.getByRole('textbox', { name: 'Address or search' })).toBeInViewport({ ratio: 1 })
  await panel.getByRole('button', { name: 'Close browser' }).press('Enter')
  await expect(panel).toBeHidden()
  await expect(title.locator('.chat-name')).toHaveText(name)
  await expect(page.locator('.inspector')).toBeHidden()
  await back.press('Enter')
  await expect(title.locator('.chat-name')).toHaveText('Jasper')
})

test('the browser temporarily uses the thread pane without losing a reply draft', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  const reply = page.getByRole('textbox', { name: 'Reply in thread' })
  await reply.fill('Keep the sample photos here.')
  const browser = page.getByRole('button', { name: 'Browser', exact: true })
  await browser.click()
  await expect(reply).toBeHidden()
  await expect(page.getByRole('textbox', { name: 'Address or search' })).toBeVisible()
  await browser.click()
  await expect(reply).toHaveValue('Keep the sample photos here.')
})

test('search opens Browser, resizing stays separate from Inspector, and small screens use the overlay', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Browser')
  await search.press('Enter')
  const pane = page.getByRole('complementary', { name: 'Browser' })
  const resizeBrowser = page.getByRole('separator', { name: 'Resize browser' })
  await expect(pane).toBeVisible()
  await expect(pane).toHaveCSS('width', '520px')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (let i = 0; i < 8; i++) await resizeBrowser.press('ArrowLeft')
  await expect(pane).toHaveCSS('width', '600px')
  await resizeBrowser.dblclick()
  await expect(pane).toHaveCSS('width', '520px')
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await expect(pane).toBeHidden()
  await expect(page.getByRole('complementary', { name: 'Conversation details' })).toHaveCSS('width', '320px')
  await resize(520, 500)
  await expect(page.getByRole('button', { name: 'Show sidebar', exact: true })).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Browser', exact: true }).click()
    await expect(pane).toBeInViewport({ ratio: 1 })
    await expect(pane.getByRole('textbox')).toBeFocused()
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.mouse.move(5, 350)
    await pane.screenshot({ path: 'test-results/browser-small-' + colorScheme + '.png', scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Browser', exact: true })).toBeFocused()
  }
})
