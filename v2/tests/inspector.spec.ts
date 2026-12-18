import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test, jasper } from './support/fixture'

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const panel = (page: Page) => page.getByRole('tabpanel')

async function checkPanel(page: Page, name: string) {
  await page.mouse.move(5, 220)
  const sidebar = page.getByRole('complementary', { name: 'Conversation details' })
  await sidebar.screenshot({ path: 'test-results/' + name + '.png', scale: 'css' })
  const results = await new AxeBuilder({ page })
    .include('.inspector')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(results.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
  expect(await sidebar.locator('.info-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
}

test('Activity opens this Bot’s Jobs and chat history without changing the draft', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep these notes')
  const activity = panel(page)
  await expect(activity).not.toContainText(/Suggested|Show suggestions|Ask how to schedule|Add to meeting/i)
  await activity.getByRole('button', { name: 'Jobs', exact: true }).press('Enter')
  await expect(page.getByRole('main', { name: 'Jobs' })).toBeVisible()
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('jasper')
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep these notes')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.locator('.chat-title').click()
  await expect(activity.getByRole('button', { name: 'Jobs', exact: true })).toBeVisible()
  await activity.getByRole('button', { name: 'Chat history' }).press('Enter')
  const history = page.getByRole('dialog', { name: 'Chat history' })
  await expect(history.getByRole('combobox', { name: 'Search chats with Jasper' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(history).toHaveCount(0)
  await expect(draft).toHaveValue('Keep these notes')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('tool calls stay live, expandable and independent of inline steps', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const tools = tab(page, 'Tool calls')
  await tab(page, 'Activity').press('ArrowRight')
  await expect(tab(page, 'Library')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(tools).toBeFocused()
  await expect(tools).toHaveAttribute('aria-selected', 'true')
  await expect(panel(page)).toContainText('No tool calls')
  const inline = panel(page).getByRole('switch')
  await inline.click()
  await expect(inline).not.toBeChecked()
  const emit = (event: string, data: Record<string, unknown>) =>
    server.send('jasper', 'jasper-main', event, data, 'review')
  emit('message.start', {})
  emit('tool.start', { tool_id: 'first', name: 'search_files', args: { query: 'samples' } })
  emit('tool.complete', {
    tool_id: 'first',
    name: 'search_files',
    result_text: 'notes.txt',
    duration_s: 0.18,
  })
  const tool = { tool_id: 'second', name: 'read_file' }
  emit('tool.start', { ...tool, args: { file: 'notes.txt' } })
  emit('tool.progress', { ...tool, message: 'Reading notes', percent: 50 })
  const step = panel(page).locator('details').first()
  await expect(step).toContainText('Running · 50% · Reading notes')
  await step.locator('summary').press('Enter')
  await expect(step).toContainText('notes.txt')
  await expect(step).toContainText('Waiting for output')
  emit('tool.complete', { ...tool, result_text: 'Bring both samples and a pencil.', duration_s: 1.25 })
  emit('message.complete', { text: 'I found the list.', status: 'completed' })
  await expect(step).toContainText('Bring both samples and a pencil.')
  await expect(step).toContainText('1.3 s')
  await expect(step).not.toContainText('Running')
  await expect(panel(page).locator('details')).toHaveCount(2)
  await expect(page.locator('.chat .tool-group')).toHaveCount(0)
  await step.getByRole('region', { name: 'Output' }).focus()
  await expect(step.getByRole('region', { name: 'Output' })).toHaveCSS('outline-width', '2px')
  await tools.click()
  await checkPanel(page, 'inspector-tools')
  await inline.click()
  await expect(page.locator('.chat .tool-group')).toContainText('2 steps')
  await tab(page, 'Library').click()
  await tools.click()
  await expect(panel(page).locator('details')).toHaveCount(2)
  emit('tool.complete', { tool_id: 'third', name: 'read_file', is_error: true, result: 'File missing' })
  await expect(step).toContainText('Failed')
  await step.locator('summary').click()
  await expect(step).toContainText('File missing')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(panel(page)).toContainText('No tool calls')
  await expect(panel(page)).not.toContainText('notes.txt')
})

test('stored tool steps can load older pages and fit the smallest overlay', async ({
  hq: { page, server, resize },
}) => {
  const rows = server.threads.get('jasper-main')!
  rows.unshift(
    { role: 'tool', name: 'read_file', context: 'agenda.txt', row_id: 301 },
    { role: 'tool', name: 'internal_name', display_kind: 'internal', content: 'hidden detail' },
    ...Array.from({ length: 90 }, (_, i) => ({
      role: 'assistant',
      row_id: 400 + i,
      text: 'Earlier message ' + i,
    })),
  )
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  const separator = page.getByRole('separator', { name: 'Resize details' })
  for (let i = 0; i < 4; i++) await separator.press('ArrowRight')
  await expect(separator).toHaveAttribute('aria-valuenow', '284')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await resize(520, 500)
  await page.locator('.chat-title').click()
  await tab(page, 'Tool calls').click()
  await panel(page).getByRole('button', { name: 'Load earlier messages' }).click()
  await panel(page).locator('summary').click()
  await expect(panel(page)).toContainText('agenda.txt')
  await expect(panel(page)).toContainText('No output was recorded')
  await expect(panel(page)).not.toContainText('internal_name')
  await checkPanel(page, 'inspector-tools-narrow')
  if (process.platform === 'darwin') {
    for (const scale of ['large', 'larger', 'largest']) {
      await page.keyboard.press('Meta+=')
      await expect(page.locator('html')).toHaveAttribute('data-ui-scale', scale)
    }
    const tabs = page.getByRole('tablist', { name: 'Conversation information' })
    expect(await tabs.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await expect(tab(page, 'Sessions')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Meta+0')
    await expect(page.locator('html')).toHaveAttribute('data-ui-scale', 'standard')
  }
  await tab(page, 'Sessions').click()
  await expect(panel(page)).toContainText('No other sessions')
  server.threads.set('jasper-two', [{ role: 'assistant', text: 'A different chat', row_id: 900 }])
  await panel(page).getByRole('button', { name: 'Refresh sessions' }).click()
  await panel(page)
    .getByRole('button', { name: /Other chat/ })
    .click()
  await expect(page.locator('.inspector')).toHaveCount(0)
  await expect(page.locator('.chat .bubble')).toHaveText('A different chat')
})

test('sessions combine live and stored chats, filter by Bot and restore each draft', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  for (const [id, title] of [
    ['jasper-current', 'Materials research'],
    ['jasper-notes', 'Review notes'],
    ['jasper-time', 'Studio booking'],
    ['atlas-other', 'Atlas project'],
  ]) {
    server.threads.set(id, [{ role: 'assistant', text: 'From ' + title, row_id: 101 }])
    server.titles.set(id, title)
  }
  server.liveSessions.add('jasper-current')
  server.active.set('jasper-current', 'running')
  const draft = page.locator('#composer')
  await draft.fill('Keep my main draft')
  await tab(page, 'Activity').press('End')
  await expect(tab(page, 'Sessions')).toBeFocused()
  const sessions = panel(page)
  await expect(sessions.locator('.row')).toHaveCount(3)
  await expect(sessions).toContainText('Running')
  await expect(sessions).not.toContainText('Bot Chat')
  await expect(sessions).not.toContainText('Atlas project')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await tab(page, 'Sessions').click()
  await checkPanel(page, 'inspector-sessions')
  const search = sessions.getByRole('searchbox')
  await search.fill('not found')
  await expect(sessions).toContainText('No matching sessions')
  await search.fill('materials')
  await expect(sessions.getByRole('button', { name: /Materials research/ })).toBeVisible()
  await search.fill('review')
  await expect(sessions.locator('.row')).toHaveCount(1)
  await sessions.getByRole('button', { name: /Review notes/ }).click()
  await expect(page.locator('.chat .bubble')).toHaveText('From Review notes')
  await expect(sessions).not.toContainText('Review notes')
  await draft.fill('Keep my other draft')
  await sessions.getByRole('button', { name: /Main chat/ }).click()
  await expect(draft).toHaveValue('Keep my main draft')
  await sessions.getByRole('button', { name: /Review notes/ }).click()
  await expect(draft).toHaveValue('Keep my other draft')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(sessions).toContainText('Atlas project')
  await expect(sessions).not.toContainText('Materials research')
  await tab(page, 'Sessions').press('Home')
  await expect(tab(page, 'Activity')).toBeFocused()
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('history is still usable when live sessions fail and supports pagination and retry', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  server.failLiveList = true
  for (let i = 1; i <= 53; i++) {
    const id = 'jasper-' + i
    server.threads.set(id, [])
    server.titles.set(id, 'Studio ' + i)
  }
  await tab(page, 'Sessions').click()
  await expect(panel(page).getByRole('alert')).toContainText('Live sessions unavailable')
  await expect(panel(page).locator('.row')).toHaveCount(49)
  await panel(page).getByRole('button', { name: 'Load more sessions' }).click()
  await expect(panel(page).locator('.row')).toHaveCount(53)
  server.failLiveList = false
  server.liveSessions.add('jasper-1')
  await panel(page).getByRole('button', { name: 'Try again' }).click()
  await expect(panel(page).getByRole('alert')).toHaveCount(0)
  await expect(panel(page).locator('.row')).toHaveCount(53)
  await expect(tab(page, 'Sessions')).toBeInViewport()
})
