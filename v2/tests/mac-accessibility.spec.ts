import { test, expect, jasper } from './support/fixture'

test('minimized editors stop blinking and restore the insertion point for the first key', async ({
  hq: { app, page },
}) => {
  await jasper(page)
  const editor = page.locator('#composer')
  await editor.fill('Keep these words')
  await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5))
  const caret = () => editor.evaluate(el => getComputedStyle(el).getPropertyValue('caret-animation'))
  await expect.poll(caret).toBe('auto')
  const win = await app.browserWindow(page)
  try {
    await win.evaluate(w => w.minimize())
    await expect.poll(caret, { timeout: 13_000 }).toBe('manual')
  } finally {
    await win.evaluate(w => { w.restore(); w.show(); w.focus() })
    await win.dispose()
  }
  await expect.poll(caret).toBe('auto')
  await expect(editor).toBeFocused()
  await page.keyboard.type('all ')
  await expect(editor).toHaveValue('Keep all these words')
})

test('system contrast and reduced transparency apply live without changing the saved appearance', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  await resize(520, 500)
  const cdp = await page.context().newCDPSession(page)
  const preferences = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings') || '{}').chatStyle)
  const original = await preferences()
  try {
    for (const scheme of ['light', 'dark']) {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-contrast', value: 'more' },
          { name: 'prefers-color-scheme', value: scheme },
          { name: 'prefers-reduced-transparency', value: 'reduce' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      })
      const root = page.locator('html')
      await expect(root).toHaveAttribute('data-contrast', 'high')
      await expect(root).toHaveAttribute('data-theme', scheme)
      const overlay = page.locator('.drop-overlay')
      await page.locator('main.chat').evaluate((el) => {
        const files = new DataTransfer()
        files.items.add(new File(['fictional'], 'studio.txt'))
        el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: files }))
      })
      await expect(overlay).toBeVisible()
      await expect(overlay).toHaveCSS('backdrop-filter', 'none')
      await expect(overlay).toHaveCSS('background-color', /^rgb\(/)
      await page.screenshot({ path: info.outputPath('contrast-' + scheme + '.png') })
      await page.locator('main.chat').dispatchEvent('dragleave')
      await expect(overlay).toHaveCount(0)
      await page.locator('.transcript').evaluate((el) => {
        el.scrollTop = 0
      })
      const jump = page.getByRole('button', { name: 'Scroll to bottom' })
      await expect(jump).toHaveCSS('backdrop-filter', 'none')
      await expect(jump).toHaveCSS('background-color', /^rgb\(/)
      await jump.press('Enter')
      await expect(jump).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Settings navigation' }).press('Enter')
    await settings.getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
    const contrast = settings.getByRole('switch', { name: 'Increase contrast' })
    await expect(contrast).toHaveAttribute('aria-checked', 'true')
    await expect(contrast).toBeDisabled()
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-contrast', value: 'no-preference' }],
    })
    await expect(contrast).toBeEnabled()
    await expect(contrast).toHaveAttribute('aria-checked', 'false')
    expect(await preferences()).toEqual(original)
    await contrast.press('Space')
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high')
  } finally {
    await cdp.detach()
  }
})

test('announcements mark progress, decisions and errors without echoing private streamed text', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const updates = page.locator('.chat-announcement[aria-live=polite]'),
    urgent = page.locator('.chat-announcement[aria-live=assertive]')
  const emit = (name: string, p: Record<string, unknown>, turn: string) =>
    server.send('jasper', 'jasper-main', name, p, turn)
  await expect(updates).toHaveText('')
  emit('message.start', {}, 'a')
  await expect(updates).toHaveText('Working on a reply.')
  emit('message.delta', { text: 'Sample count 15' }, 'a')
  emit('message.complete', { text: 'Sample count 15', status: 'completed' }, 'a')
  await expect(updates).toHaveText('Reply ready.')
  emit('message.start', {}, 'b')
  emit('error', { message: 'Private data problem' }, 'b')
  await expect(urgent).toHaveText('Reply failed.')
  emit('message.start', {}, 'c')
  emit(
    'clarify.request',
    { prompt_id: 'private', question: 'How many samples?', reason: 'Cost estimate' },
    'c',
  )
  await expect(updates).toHaveText('A reply needs your input.')
  await expect(urgent).toHaveText('')
  await expect(page.locator('.transcript')).toHaveAttribute('aria-live', 'off')
})
