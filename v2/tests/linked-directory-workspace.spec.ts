import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const linked = (page: Page) => page.locator('dialog.linked-chat')
async function choose(page: Page, ...names: RegExp[]) {
  await button(page, 'Search').click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Add Bots from gateways')
  await search.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Add Bots from gateways' })
  for (const name of names) {
    const toggle = dialog.getByRole('switch', { name })
    await toggle.click()
    await expect(toggle).toBeChecked()
  }
  await button(page, 'Done').click()
  await expect(dialog).toHaveCount(0)
}

test('linked OpenClaw directory opens from Bots, a pin, search, the edge and the title without crossing sources', async ({
  hq: { page, app, resize, server },
}, info) => {
  const studio = await gateway(false)
  const archive = await gateway(false)
  try {
    await jasper(page)
    await page.locator('#composer').fill('Local draft')
    const days = [
      { key: sid, agentId: 'main' },
      { key: 'agent:main:brief', label: 'Spring brief' },
      { key: 'agent:main:private', label: 'Hidden notes', hidden: true },
      { key: 'agent:maple:studio', label: 'Maple only' },
      { key: 'agent:main:mismatch', agentId: 'maple', label: 'Mismatched Bot' },
      { key: 'agent:main:archived', archived: true, label: 'Archived notes' },
      { key: 'agent:main:subagent:task', label: 'Internal work' },
      { key: 'agent:main:cron:automated', label: 'Daily job' },
      { key: 'agent:main:studio', label: 'Studio notes', pinned: true, updatedAt: Date.now() },
    ]
    studio.methods['sessions.list'] = ({ offset = 0 }) => {
      const sessions = days.slice(offset, offset + 4)
      return {
        sessions,
        hasMore: offset + sessions.length < days.length,
        nextOffset: offset + sessions.length,
      }
    }
    archive.methods['sessions.list'] = () => ({
      sessions: [{ key: 'agent:main:studio', label: 'Archive notes' }],
    })
    for (const [address, name] of [
      [studio.address, 'Print shop'],
      [archive.address, 'Archive'],
    ]) {
      await page.evaluate(
        ({ address, name }) =>
          window.hq.call('openClawAdd', {
            address,
            name,
            method: 'token',
            secret: 'fictional-token',
            stayInPicker: true,
          }),
        { address, name },
      )
    }
    await choose(page, /Nova.*Print shop/, /Nova.*Archive/)
    const bot = page.getByTitle('Nova · @main · Print shop', { exact: true })
    const chat = linked(page)
    const heading = chat.getByRole('heading', { name: 'Chats with Nova' })
    const input = chat.getByRole('searchbox', { name: 'Search chats with Nova' })
    const chooseChat = (name: string) => chat.getByRole('button', { name, exact: true })
    const composer = chat.getByRole('textbox', { name: 'Message Nova' })
    const excluded =
      /Hidden notes|Maple only|Mismatched Bot|Archived notes|Internal work|Daily job|Archive notes/
    const opens = () =>
      studio.calls.filter((c) => c.method === 'chat.history').map((c) => c.params.sessionKey)
    await bot.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Chat history', exact: true }).press('Enter')
    await expect(heading).toBeVisible()
    await expect(input).toBeFocused()
    await expect(chat).toContainText('Print shop · @main')
    await expect(chooseChat('Spring brief')).toBeVisible()
    await expect(chat).not.toContainText(excluded)
    await chooseChat('Load more chats').click()
    await expect(chooseChat('Studio notes')).toBeVisible()
    await expect(chooseChat('Load more chats')).toHaveCount(0)
    await expect(chat).not.toContainText(excluded)
    expect(opens()).toEqual([])
    await page.keyboard.press('Escape')
    await expect(bot).toBeFocused()
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    await bot.hover()
    await button(page, 'Chat history for @main · Print shop').click()
    await expect(chooseChat('Spring brief')).toBeEnabled()
    await input.fill('studio')
    await expect(chooseChat('Studio notes')).toBeEnabled()
    await expect(chooseChat('Spring brief')).toHaveCount(0)
    expect(opens()).toEqual([])
    await input.press('Enter')
    await expect(composer).toBeFocused()
    await expect(chat).toContainText('The press arrives on Friday.')
    expect(opens()).toEqual(['agent:main:studio'])
    await composer.fill('Studio draft')
    await chooseChat('Chats').press('Enter')
    await expect(heading).toBeVisible()
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(composer).toBeFocused()
    await expect(composer).toHaveValue('Studio draft')
    await chooseChat('Other chats with Nova').click()
    await chooseChat('Main chat').click()
    await composer.fill('Linked main draft')
    await chooseChat('Chats').click()
    await chooseChat('New chat').click()
    await composer.fill('New draft')
    await chooseChat('Back to Nova').click()
    await expect(composer).toHaveValue('Linked main draft')
    await page.keyboard.press('Escape')
    await bot.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Pin Bot' }).press('Enter')
    await expect(page.locator('.pin-grid').getByTitle('Nova · @main · Print shop')).toBeVisible()
    await bot.hover()
    await page.mouse.wheel(86, 0)
    await expect(heading).toBeVisible()
    await expect(chooseChat('Spring brief')).toBeEnabled()
    await chooseChat('New chat').click()
    await expect(composer).toHaveValue('New draft')
    await page.keyboard.press('Escape')
    await button(page, 'Search').click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Chats with Nova Archive')
    await page.getByRole('option', { name: /^Chats with Nova.*Archive/ }).click()
    await expect(heading).toBeVisible()
    await expect(chooseChat('Archive notes')).toBeEnabled()
    await expect(chat).not.toContainText(/Spring brief|Studio notes|Print shop/)
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      if (width === 520)
        await page.addStyleTag({
          content: ':root { --type-control: 18px; --type-body: 19px; --type-caption: 16px }',
        })
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce', contrast: 'more' })
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
        await expect(heading).toBeInViewport({ ratio: 1 })
        await expect(input).toBeInViewport({ ratio: 1 })
        await expect(chooseChat('New chat')).toBeInViewport({ ratio: 1 })
        await expect(chooseChat('Archive notes')).toBeInViewport({ ratio: 1 })
        await chat.screenshot({
          path: info.outputPath('directory-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
        })
      }
    }
    const audit = await new AxeBuilder({ page })
      .include('dialog.linked-chat')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .setLegacyMode()
      .analyze()
    expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
    await input.fill('not here')
    await expect(chat.getByText('No matching chats')).toBeVisible()
    await chooseChat('Clear search').click()
    await input.press('ArrowDown')
    await expect(chooseChat('Main chat')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(chooseChat('Archive notes')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(composer).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    expect(app.windows()).toHaveLength(1)
    expect(
      [...studio.calls, ...archive.calls, ...server.calls].filter((c) =>
        ['chat.send', 'sessions.create', 'prompt.submit', 'session.create'].includes(c.method),
      ),
    ).toEqual([])
  } finally {
    archive.close()
    studio.close()
  }
})

test('linked Hermes history searches saved and live chats beyond page one and restores each draft', async ({
  hq,
}) => {
  const { page, server, app } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await win.dispose()
    await remote.locator('#composer').fill('For Nova')
    await page.locator('#composer').fill('For Jasper')
    await choose(remote, /Jasper.*Local Hermes/)
    for (let i = 0; i < 52; i++) {
      server.threads.set('jasper-saved-' + i, [])
      server.titles.set('jasper-saved-' + i, 'Saved ' + i)
    }
    for (const [id, title] of [
      ['jasper-older', 'Older sketch'],
      ['jasper-live', 'Live sketch'],
      ['jasper-cron', 'Nightly sketch'],
      ['jasper-room', 'Room sketch'],
      ['atlas-other', 'Other sketch'],
      ['jasper-hidden', 'Private sketch'],
    ]) {
      server.threads.set(id, [{ role: 'assistant', text: title + ' ready', row_id: 907 }])
      server.titles.set(id, title)
    }
    server.liveSessions.add('jasper-live')
    server.sessionSources.set('jasper-cron', 'cron')
    server.sessionSources.set('jasper-room', 'bot_room')
    server.hiddenGroupSessions.add('jasper-hidden')
    const bot = remote.getByTitle('Jasper · @jasper · Local Hermes', { exact: true })
    await bot.click({ button: 'right' })
    await remote.getByRole('menuitem', { name: 'Chat history' }).click()
    const chat = linked(remote)
    const search = chat.getByRole('searchbox', { name: 'Search chats with Jasper' })
    await expect(search).toBeFocused()
    await expect(chat.getByText('Saved 0', { exact: true })).toBeVisible()
    await search.fill('sketch')
    await expect(chat.getByRole('button', { name: /sketch/ })).toHaveCount(2)
    await expect(chat).not.toContainText(/Nightly sketch|Room sketch|Other sketch|Private sketch|Saved/)
    await chat.getByRole('button', { name: 'Live sketch' }).click()
    const input = chat.getByRole('textbox')
    await expect(chat).toContainText('Live sketch ready')
    await input.fill('Draft for live')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await search.fill('older sketch')
    await chat.getByRole('button', { name: 'Older sketch' }).click()
    await expect(chat).toContainText('Older sketch ready')
    await input.fill('Draft for older')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await search.fill('live sketch')
    await chat.getByRole('button', { name: 'Live sketch' }).click()
    await expect(input).toHaveValue('Draft for live')
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('For Nova')
    await expect(page.locator('#composer')).toHaveValue('For Jasper')
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  } finally {
    studio.close()
  }
})
