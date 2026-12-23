import type { Page } from '@playwright/test'
import { test, expect, jasper, isolateTestPointer, otherChats } from './support/fixture'

test.use({ withAgent: true, visualReferences: true })

async function openSessions(page: Page) {
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
}

test('Sessions starts a local draft, keeps its text through Bot and project changes, and returns to chat', async ({
  hq: { page, server, resize },
}) => {
  server.projectLists.set('jasper', [
    { id: 'book', name: 'Book release', slug: 'book', created_at: 100 },
    { id: 'old', name: 'Old drafts', slug: 'old', archived: true, created_at: 90 },
  ])
  await jasper(page)
  await resize(1440, 900)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const composer = page.locator('#composer')
  await composer.fill('Keep the original draft in Jasper')
  await openSessions(page)
  const choose = page.getByRole('button', { name: /Change Bot$/ })
  const panel = page.getByRole('complementary', { name: 'Sessions', exact: true })
  await expect(panel).toBeVisible()
  await expect(choose).toContainText('Hermes')
  await expect(composer).toBeFocused()
  await expect(composer).toHaveValue('')
  await capture(page, 'new-light')
  await page.getByRole('button', { name: 'Plan my day' }).click()
  const text = await composer.inputValue()
  expect(text).toContain('plan today')
  await expect(composer).toBeFocused()
  await expect(page.getByRole('group', { name: 'Start with a draft' })).toBeHidden()
  await choose.press('Enter')
  await page.getByRole('menuitemradio', { name: /Jasper/ }).press('Enter')
  await expect(choose).toContainText('Jasper')
  await expect(composer).toHaveValue(text)
  const project = page.getByRole('button', { name: 'Choose project' })
  await project.click()
  const book = page.getByRole('menuitemradio', { name: /Book release/ })
  await expect(book).toBeVisible()
  await expect(page.getByRole('menuitemradio', { name: /Old drafts/ })).toHaveCount(0)
  await book.click()
  await expect(project).toContainText('Book release')
  await expect(composer).toHaveValue(text)
  await composer.fill('')
  await expect(page.getByRole('button', { name: 'Summarize this project' })).toBeVisible()
  await page.emulateMedia({ colorScheme: 'dark' })
  await capture(page, 'new-project')
  await resize(520, 500)
  await expect(project).toBeInViewport()
  await expect(composer).toBeInViewport()
  await capture(page, 'new-compact')
  await composer.fill('Keep the book draft')
  await page.keyboard.press('Escape')
  await expect(composer).toHaveValue('Keep the original draft in Jasper')
  expect(server.calls.filter((c) => ['session.create', 'prompt.submit'].includes(c.method))).toHaveLength(0)
})

test('Ask Every Time keeps an unassigned first message local until a Bot is chosen and Send is pressed', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('hq.settings')!)
    settings.newChatKey = { mode: 'session', profile: '' }
    localStorage.setItem('hq.settings', JSON.stringify(settings))
  })
  await page.reload()
  await jasper(page)
  await openSessions(page)
  const composer = page.locator('#composer')
  await expect(page.getByRole('button', { name: 'Choose a Bot', exact: true })).toBeVisible()
  await expect(page.locator('#session-list')).toContainText('No matching chats.')
  await capture(page, 'new-ask')
  await composer.fill('Plan a book signing')
  await composer.press('Enter')
  await page.getByRole('menuitemradio', { name: /Scout/ }).click()
  await expect(composer).toHaveValue('Plan a book signing')
  await expect(composer).toBeFocused()
  expect(server.calls.filter((c) => ['session.create', 'prompt.submit'].includes(c.method))).toHaveLength(0)
  await composer.press('Enter')
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.profile))
    .toEqual(['scout'])
  await expect(page.locator('.session-heading')).toBeHidden()
  await expect(page.getByRole('complementary', { name: 'Sessions', exact: true })).toBeVisible()
})

test('Sessions protects another Bot’s draft and only changes defaults through the options menu', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const composer = page.locator('#composer')
  await openSessions(page)
  const options = page.getByRole('button', { name: 'New chat options' })
  await options.click()
  await page.getByRole('menuitemcheckbox', { name: 'Show suggestions' }).click()
  await expect(page.getByRole('group', { name: 'Start with a draft' })).toBeHidden()
  await options.click()
  await page.getByRole('menuitemradio', { name: 'Ask Every Time' }).click()
  await page.getByRole('button', { name: 'Choose a Bot', exact: true }).click()
  await page.getByRole('menuitemradio', { name: /Scout/ }).click()
  await composer.fill('Scout’s draft')
  await page
    .getByRole('complementary', { name: 'Sessions', exact: true })
    .getByRole('button', { name: 'New chat', exact: true })
    .click()
  await page.getByRole('button', { name: 'Choose a Bot', exact: true }).click()
  await page.getByRole('menuitemradio', { name: /Hermes/ }).click()
  await composer.fill('For Hermes only')
  await page.getByRole('button', { name: /Change Bot$/ }).click()
  await page.getByRole('menuitemradio', { name: /Scout/ }).click()
  await expect(page.getByText(/already has a draft/)).toBeVisible()
  await expect(composer).toHaveValue('For Hermes only')
  await composer.fill('')
  await page.getByRole('button', { name: /Change Bot$/ }).click()
  await page.getByRole('menuitemradio', { name: /Scout/ }).click()
  await expect(composer).toHaveValue('Scout’s draft')
  expect(server.calls.filter((c) => ['session.create', 'prompt.submit'].includes(c.method))).toHaveLength(0)
})

async function capture(page: Page, name: string) {
  if (!process.env.HQ_SESSION_CAPTURES) return
  await page.mouse.move(6, 44)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.screenshot({
    path: 'test-results/panel-' + name + '.png',
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
  })
}

test('Sessions takes the Bots width, keeps the project and switches chats in place', async ({
  hq: { app, page, server, resize },
}) => {
  server.threads.set('scout-travel', [{ role: 'assistant', row_id: 1, text: 'The travel options are ready.' }])
  server.titles.set('scout-travel', 'Travel options')
  await isolateTestPointer(app, page)
  const data = [
    [
      'cover',
      'Cover design',
      'The blue cover is ready for review.',
      'Which cover should we take to print?',
      'I’d use the blue cover. The white lettering is easier to read, especially at thumbnail size.',
      'What still needs checking?',
      '**Before we send the cover**\n\n- Check the spine width against the final page count.\n- Confirm the barcode has enough white space.\n- Review a printed proof in daylight.',
    ],
    [
      'proof',
      'Print schedule',
      'The first proof arrives on Tuesday.',
      'When do the proofs arrive?',
      'The printer expects to deliver the first proof on Tuesday morning. We have until Friday to approve it.',
      'Can we review it together on Wednesday?',
      'Wednesday works. Bring the cover samples and the marked-up pages so we can check both in one sitting.',
    ],
    ['event', 'Launch event', 'The bookshop can fit 45 guests.'],
    ['photos', 'Author photos', 'Three portraits are shortlisted.'],
    ['copy', 'Back cover copy', 'The new version is 95 words.'],
    ['press', 'Press kit', 'The review copies are ready.'],
    ['orders', 'Bookshop orders', 'Six shops confirmed quantities.'],
  ]
  server.projectLists.set('jasper', [
    { id: 'book', name: 'Book release', slug: 'book', created_at: 100 },
    { id: 'gallery', name: 'Gallery show', slug: 'gallery', created_at: 90 },
  ])
  server.projectRows.set(
    'jasper/book',
    data.map(([k, title, preview, ...chat], i) => {
      const id = 'jasper-' + k
      server.threads.set(
        id,
        (chat.length ? chat : [preview]).map((text, n) => ({
          row_id: 100 + 10 * i + n,
          role: chat.length && n % 2 === 0 ? 'user' : 'assistant',
          text,
        })),
      )
      server.titles.set(id, title)
      server.sessionPreviews.set(id, preview)
      return { id, title, preview, last_active: Math.floor(Date.now() / 1000) - 90 * i }
    }),
  )
  server.pinnedSessions.add('jasper-cover')
  server.pinnedSessions.add('jasper-proof')
  server.unreadSessions.add('jasper-event')
  await resize(1220, 790)
  await page.emulateMedia({ colorScheme: 'dark' })
  await jasper(page)
  const close = page.getByRole('button', { name: 'Close details' })
  if (await close.isVisible()) await close.click()
  const bots = page.locator('.sidebar')
  const divider = page.getByRole('separator', { name: 'Resize sidebar' })
  const width = await bots.evaluate((el) => el.clientWidth)
  const main = page.getByRole('main', { name: 'Sessions', exact: true })
  const panel = page.getByRole('complementary', { name: 'Sessions', exact: true })
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const more = rail.getByRole('button', { name: 'More', exact: true })
  const menu = page.getByRole('group', { name: 'More destinations' })
  const composer = page.locator('#composer')
  const chat = async (name: string, text: string) => {
    await expect(page.locator('.chat-name')).toHaveText(name)
    await expect(page.locator('.message').last()).toContainText(text)
    await expect(panel.locator('.sessions-page > div:not([hidden]) [aria-current="true"]')).toContainText(
      name,
    )
    await expect(composer).toBeFocused()
    await expect.poll(() => panel.evaluate((el) => el.clientWidth)).toBe(width)
  }

  await more.click()
  await menu.getByRole('button', { name: 'Sessions', exact: true }).click()
  await expect(panel.locator('.directory-list')).toContainText('Scout')
  await expect(page.getByRole('button', { name: 'Chat with Hermes · Change Bot' })).toBeVisible()
  await expect(composer).toBeFocused()
  await expect.poll(() => panel.evaluate((el) => el.clientWidth)).toBe(width)
  await capture(page, 'new-chat')
  const cover = panel.getByRole('button', { name: /^Cover design/ })
  await expect(cover).toBeVisible()
  await cover.press('Enter')
  await chat('Cover design', 'printed proof in daylight')
  await capture(page, 'chats')
  await panel.getByRole('button', { name: 'Expand Sessions' }).click()
  await main.getByRole('button', { name: 'Projects', exact: true }).click()
  await main.getByRole('button', { name: /^Book release/ }).click()
  await expect(main.getByRole('button', { name: /^Bookshop orders/ })).toBeVisible()
  await capture(page, 'book')
  await main.getByRole('button', { name: /^Print schedule/ }).click()
  await chat('Print schedule', 'the marked-up pages')
  await capture(page, 'project')
  await composer.fill('Bring the swatches')
  await panel.getByRole('button', { name: /^Cover design/ }).click()
  await chat('Cover design', 'printed proof in daylight')
  await capture(page, 'switch')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await capture(page, 'light')
  await panel.getByRole('button', { name: 'Expand Sessions' }).click()
  await expect(main.getByRole('button', { name: 'Back to projects' })).toBeVisible()
  await main.getByRole('button', { name: /^Print schedule/ }).click()
  await chat('Print schedule', 'the marked-up pages')
  await expect(composer).toHaveValue('Bring the swatches')
  await panel.getByRole('button', { name: 'Projects', exact: true }).click()
  await expect(panel.getByRole('button', { name: /^Book release/ })).toBeFocused()
  await expect(composer).toHaveValue('Bring the swatches')
  await divider.press('ArrowRight')
  await expect.poll(() => panel.evaluate((el) => el.clientWidth)).toBe(width + 10)
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.locator('#bot-list')).toBeVisible()
  await expect.poll(() => bots.evaluate((el) => el.clientWidth)).toBe(width + 10)
  await expect(composer).toHaveValue('Bring the swatches')
  await capture(page, 'bots')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

test('pinned Sessions and search keep the same filters in the narrow drawer', async ({
  hq: { page, server, resize },
}) => {
  for (const id of ['first', 'second']) {
    const sid = 'jasper-' + id
    server.threads.set(sid, [{ row_id: 1, role: 'assistant', text: id + ' plan' }])
    server.titles.set(sid, 'Sketch ' + id)
  }
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Pin Sessions', exact: true }).click()
  await page.keyboard.press('Escape')
  const pin = rail.getByRole('button', { name: 'Sessions', exact: true })
  await pin.click()
  const main = page.getByRole('main', { name: 'Sessions' })
  const panel = page.getByRole('complementary', { name: 'Sessions', exact: true })
  await panel.getByRole('searchbox').fill('Sketch')
  await panel.getByLabel('Filter all chats').selectOption('week')
  await expect(panel.locator('.session-conversation')).toHaveCount(2)
  await panel.getByRole('button', { name: /^Sketch first/ }).click()
  await expect(pin).toHaveAttribute('aria-current', 'page')
  await expect(panel.getByRole('searchbox')).toHaveValue('Sketch')
  await expect(panel.getByLabel('Filter all chats')).toHaveValue('week')
  await resize(520, 500)
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await expect(panel.getByRole('button', { name: /^Sketch first/ })).toBeFocused()
  await panel.getByRole('button', { name: /^Sketch second/ }).press('Enter')
  await expect(page.locator('.chat-name')).toHaveText('Sketch second')
  await expect(page.locator('#composer')).toBeFocused()
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await expect(panel.getByRole('searchbox')).toHaveValue('Sketch')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toBeFocused()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('Sessions')
  await input.press('Enter')
  await expect(main.getByRole('searchbox')).toHaveValue('Sketch')
  await expect(main.getByLabel('Filter all chats')).toHaveValue('week')
})

test('reading a chat below the fold preserves the list when the inspector opens', async ({
  hq: { page, server, resize },
}) => {
  for (let index = 1; index <= 26; index++) {
    const sid = 'jasper-proof-' + index
    server.threads.set(sid, [{ row_id: 1, role: 'assistant', text: 'Review page ' + index }])
    server.titles.set(sid, 'Proof ' + index)
  }
  const sid = 'jasper-proof-19'
  server.unreadSessions.add(sid)
  await jasper(page)
  await resize(1050, 650)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  const panel = page.getByRole('complementary', { name: 'Sessions', exact: true })
  const row = panel.getByRole('button', { name: /^Proof 19\b/ })
  await expect(row).toHaveAttribute('data-unread', 'true')
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const offset = await panel.locator('.directory-list').evaluate((el) => el.scrollTop)
  expect(offset).toBeGreaterThan(0)
  await row.click()
  const current = panel.locator('.session-conversation[aria-current]')
  await expect(current).toContainText('Proof 19')
  await expect(current).not.toHaveAttribute('data-unread')
  await expect(page.locator('.chat-name')).toHaveText('Proof 19')
  await page.locator('.chat-tabs-all').click()
  await expect(otherChats(page)).toBeVisible()
  await expect(current).toBeInViewport()
  await expect(panel.locator('.directory-list')).toHaveJSProperty('scrollTop', offset)
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  expect(server.unreadSessions.has(sid)).toBe(false)
})

test('Sessions clears Working when a listed turn finishes and keeps other runs visible', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  server.threads.set('jasper-side', [])
  server.titles.set('jasper-side', 'Book outline')
  server.active.set('jasper-side', 'outline')
  server.threads.set('jasper-review', [])
  server.titles.set('jasper-review', 'Cover review')
  server.active.set('jasper-review', 'review')
  await openSessions(page)
  const rows = page.locator('#session-list .session-subject')
  const main = rows.filter({ hasText: 'Cover review' })
  const side = rows.filter({ hasText: 'Book outline' })
  await main.click()
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await expect(main).toContainText('Working')
  await expect(side).toContainText('Working')
  server.complete('jasper', 'Review finished.', 'jasper-review')
  await expect(main).toHaveText('Cover review')
  await expect(side).toContainText('Working')
  server.active.delete('jasper-side')
  server.send('jasper', 'jasper-side', 'sessions.changed', {})
  await expect(side).toHaveText('Book outline')
})
