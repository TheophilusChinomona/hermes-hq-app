import { AxeBuilder } from '@axe-core/playwright'
import { escapeViewer, openViewer } from './support/viewer'
import { test, expect, jasper } from './support/fixture'

test.use({ withAgent: true })

test('chat, writing and creation menus keep separate jobs and fit the compact window', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  const menu = page.getByRole('menu')
  const chat = page.getByRole('button', { name: 'Chat actions', exact: true })
  const composer = page.getByRole('button', { name: 'Composer actions' })
  const rows = menu.locator('button > .menu-label')
  const account = page.getByRole('button', { name: /Account menu/ })
  await account.click()
  await expect(menu.getByText('Connect apps')).toBeVisible()
  await account.click()
  await expect(menu).toHaveCount(0)
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await chat.click()
      await expect(rows).toHaveText([
        'Share',
        'Find in chat',
        'Bot Info',
        'New chat',
        'Branch chat',
        'Threads',
        'Read Replies Aloud',
        'Files',
        'Watch browser',
        'View screen',
        'Mark Bot as unread',
        'Mute Bot',
        'Pin Bot',
      ])
      expect(await menu.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
      await page.screenshot({ path: info.outputPath('chat-' + width + '-' + colorScheme + '.png') })
      if (width === 520) {
        const audit = await new AxeBuilder({ page }).include('.menu').withRules(['color-contrast']).setLegacyMode().analyze()
        expect(audit.violations).toEqual([])
      }
      await chat.click()
      await expect(menu).toHaveCount(0)
      await chat.press('Enter')
      const shortcuts = menu.locator('.menu-shortcut button')
      await expect(shortcuts).toHaveCount(3)
      await expect(shortcuts.last().locator('.face')).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await expect(shortcuts.first()).toBeFocused()
      await page.keyboard.press('ArrowLeft')
      await expect(shortcuts.last()).toBeFocused()
      await page.keyboard.press('ArrowRight')
      await expect(shortcuts.first()).toBeFocused()
      await menu.getByRole('menuitem', { name: 'Files', exact: true }).press('ArrowRight')
      await expect(menu.getByRole('menuitem', { name: 'Working folder…' })).toBeFocused()
      await expect(menu.getByRole('menuitem', { name: 'File changes…' })).toBeVisible()
      await page.keyboard.press('ArrowLeft')
      await expect(menu.getByRole('menuitem', { name: 'Files', exact: true })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(chat).toBeFocused()
      await page.locator('#composer').fill('Keep this thought')
      await composer.click()
      await expect(menu.getByText('Model', { exact: true })).toBeVisible()
      await expect(menu.getByText(/New chat|New group chat|Connect apps|Chat history/)).toHaveCount(0)
      expect(await menu.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
      await composer.click()
      await expect(menu).toHaveCount(0)
    }
  }
})

test('both viewing shortcuts target this Bot and open without taking control', async ({
  hq: { app, page, server },
}) => {
  await jasper(page)
  server.display.mode = 'mac'
  const trigger = page.getByRole('button', { name: 'Chat actions', exact: true })
  await trigger.click()
  const browser = await openViewer(app, page, 'watchBrowser', () =>
    page.getByRole('menuitem', { name: 'Watch browser' }).click(),
  )
  await expect(browser.getByRole('dialog', { name: 'Watch Jasper’s browser' })).toBeVisible()
  await escapeViewer(browser)
  await trigger.click()
  const screen = await openViewer(app, page, 'screen', () =>
    page.getByRole('menuitem', { name: 'View screen' }).click(),
  )
  await expect(screen.getByRole('button', { name: 'Take control' })).toBeEnabled()
  expect(server.display.holder).toBe('agent')
  await screen.getByRole('button', { name: 'Close dialog' }).click()
  await expect(page.locator('.screen-dialog')).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'display.start')).toHaveLength(0)
})

test('reuse confirms an insertion, preserves the quote and never submits a prompt', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  const sent = page.locator('.message.user .bubble').last()
  const answer = page.locator('.message.assistant .bubble').last()
  const input = page.locator('#composer')
  const choice = page.getByRole('dialog', { name: 'Insert into draft?' })
  await answer.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).click()
  await input.evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['Bring both samples'], 'sample-list.txt', { type: 'text/plain' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.hq.call('draftIndex', undefined)).flatMap((item) =>
          item.labels.map((file) => file.name),
        ),
      ),
    )
    .toEqual(['sample-list.txt'])
  await expect(page.locator('.attachment-tray')).toContainText('sample-list.txt')
  await input.fill('Keep my note')
  for (const action of ['Cancel', 'Insert']) {
    await sent.press('Shift+F10')
    await expect(page.getByRole('menuitem', { name: 'Use in draft…' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('message.png') })
    await page.getByRole('menuitem', { name: 'Use in draft…' }).click()
    await expect(choice.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.screenshot({ path: info.outputPath('insert.png') })
    await choice.getByRole('button', { name: action, exact: true }).click()
    await expect(input).toHaveValue(
      action === 'Cancel' ? 'Keep my note' : 'Keep my note\nGreat. Let’s go with that.',
    )
    await expect(page.locator('.attachment-tray')).toContainText('sample-list.txt')
    await expect(page.locator('.quote-preview')).toContainText('All set for Friday.')
  }
  await input.fill('')
  await answer.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Reuse prompt in draft' }).click()
  await expect(input).toHaveValue('Great. Let’s go with that.')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

test('search finds the same viewers and leaves the selected Bot and draft in place', async ({
  hq: { app, page, server },
}) => {
  await jasper(page)
  server.display.mode = 'mac'
  const draft = page.locator('#composer')
  await draft.fill('Review the samples')
  for (const name of ['Watch browser', 'View screen']) {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('combobox').first()
    await search.fill(name)
    const viewer = await openViewer(app, page, name === 'View screen' ? 'screen' : 'watchBrowser', () =>
      search.press('Enter'),
    )
    const dialog = viewer.getByRole('dialog', {
      name: name === 'View screen' ? 'Jasper’s computer' : 'Watch Jasper’s browser',
    })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await expect(draft).toHaveValue('Review the samples')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
  }
})
