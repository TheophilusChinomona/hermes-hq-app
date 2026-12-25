import type { Page } from '@playwright/test'
import { test, expect, jasper, type Fixture } from './support/fixture'

type Data = Record<string, any>
const now = Math.floor(Date.now() / 1000),
  day = 86_400
const chats: [string, string, Data][] = [
  ['jasper-poster', 'Poster notes', { last_active_at: now - 60 }],
  ['jasper-old', 'Winter prints', { last_active_at: now - 400 * day }],
  ['jasper-tele', 'Studio keys', { source: 'telegram', last_active_at: now - 120 }],
  ['jasper-slack', 'Paper order', { source: 'slack', last_active_at: now - 300 }],
  [
    'jasper-moved',
    'Handed over',
    { handoff_platform: 'signal', handoff_state: 'completed', last_active_at: now - 90 },
  ],
]
function seed(server: Fixture) {
  for (const [id, title] of chats) {
    server.threads.set(id, [{ row_id: 5, role: 'assistant', text: title + ' are ready.' }])
    server.titles.set(id, title)
  }
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params: Data) => {
    const result = answer(profile, method, params) as Data
    for (const item of method === 'session.list' ? result.sessions : [])
      Object.assign(item, chats.find(([id]) => id === item.id)?.[2])
    return result
  }
}
async function open(page: Page) {
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  const list = page.getByRole('complementary', { name: 'Sessions', exact: true })
  const row = (name: string | RegExp) =>
    list.locator('.session-conversation').filter({ hasText: name, visible: true })
  await expect(row('Poster notes')).toBeVisible()
  return {
    list,
    row,
    headings: () => list.locator('.directory-list .section-title > span').allTextContents(),
  }
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: 'test-results/list-' + name + '.png', scale: 'css' })

test('chats from other apps share one row and a page of their own', async ({
  hq: { page, server, resize },
}) => {
  seed(server)
  const { list, row, headings } = await open(page)
  const folder = list.locator('.other-apps-row')
  await expect(folder).toContainText('Other apps')
  await expect(folder).toContainText('Telegram, Slack · 2 chats')
  await expect(row('Studio keys')).toHaveCount(0)
  await expect(row('Handed over').getByRole('img', { name: 'Signal' })).toBeVisible()
  expect((await headings()).at(-1)).toBe('Older')
  await shot(page, 'other-apps')
  await folder.click()
  await expect(list.getByRole('heading', { name: 'Other apps' })).toBeVisible()
  await expect.poll(headings).toEqual(['Telegram', 'SSlack'])
  await expect(row('Studio keys').getByRole('img', { name: 'Telegram' })).toBeVisible()
  await shot(page, 'other-apps-page')
  await row('Studio keys').click()
  await expect(page.locator('.chat .bubble')).toContainText('Studio keys are ready.')
  server.send('jasper', 'jasper-tele', 'clarify.request', {
    prompt_id: 'keys',
    question: 'Which key?',
    reason: 'Two are free.',
    choices: ['Front', 'Back'],
  })
  await expect(row('Studio keys')).toContainText('Choose between two options')
  await list.getByRole('button', { name: 'Back to chats' }).click()
  await expect(folder).toBeFocused()
  await expect(folder).toContainText('Needs you')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'other-apps-waiting')
  // Pinned, it also sits with the other pinned chats.
  await list.getByRole('searchbox').fill('Paper')
  await expect(row('Paper order')).toBeVisible()
  await expect(folder).toHaveCount(0)
  await list.getByRole('searchbox').fill('')
  await list.getByRole('button', { name: /Sort and group chats/ }).click()
  await page.getByRole('menuitem', { name: 'Include in All chats' }).press('ArrowRight')
  await page.getByRole('menuitemcheckbox', { name: 'Other apps' }).press('Enter')
  await expect(folder).toHaveCount(0)
  await resize(520, 500)
})

test('a saved sort by Updated keeps what needs attention and the dates apart', async ({
  hq: { page, server },
}) => {
  seed(server)
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem(
      'hq.settings',
      JSON.stringify({
        ...saved,
        sessionPrefs: { ...saved.sessionPrefs, sortBy: 'updated', groupBy: 'date' },
      }),
    )
  })
  await page.reload()
  const { row, headings } = await open(page)
  await expect.poll(async () => (await headings())[0]).toBe('Today')
  await row('Handed over').click()
  server.send('jasper', 'jasper-moved', 'clarify.request', {
    prompt_id: 'one',
    question: 'Ready?',
    reason: 'It is set.',
  })
  await expect.poll(async () => (await headings())[0]).toBe('Needs you')
})

test('a working chat shows its step, and Return opens the first match', async ({ hq: { page, server } }) => {
  seed(server)
  const { list, row } = await open(page)
  await row('Poster notes').click()
  await expect(page.locator('.chat .bubble')).toContainText('Poster notes are ready.')
  server.send('jasper', 'jasper-poster', 'message.start', {})
  server.send('jasper', 'jasper-poster', 'tool.start', {
    tool_id: 'one',
    name: 'read_file',
    args: { path: 'site/notes.md' },
  })
  await expect(row('Poster notes')).toContainText('Reading notes.md…')
  await shot(page, 'step')
  server.send('jasper', 'jasper-poster', 'tool.complete', {
    tool_id: 'one',
    name: 'read_file',
    result: 'Notes',
  })
  await page.waitForTimeout(300)
  await expect(row('Poster notes')).toContainText('Reading notes.md…')
  server.send('jasper', 'jasper-poster', 'message.delta', { text: 'Done' })
  await expect(row('Poster notes')).not.toContainText('Reading notes.md…')
  server.send('jasper', 'jasper-poster', 'message.complete', { text: 'Done.', status: 'completed' })
  await expect(row('Poster notes')).not.toContainText('Reading notes.md…')
  const search = list.getByRole('searchbox')
  await search.fill('Winter')
  await search.press('Enter')
  await expect(page.locator('.chat')).toContainText('Winter prints are ready.')
  await search.fill('nothing like it')
  await search.press('Enter')
  await expect(list).toContainText('No results for “nothing like it”')
  await expect(page.locator('.chat')).toContainText('Winter prints are ready.')
})

test('the Chats tab counts new chats, statuses carry numbers, and an empty view leads back', async ({
  hq: { page, server },
}) => {
  seed(server)
  chats.forEach(([id]) => {
    if (id !== 'jasper-slack') return
    server.unreadSessions.add(id)
  })
  server.unreadSessions.add('jasper-poster')
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params: Data) => {
    const result = answer(profile, method, params) as Data
    for (const item of method === 'session.list' ? result.sessions : [])
      item.unread = server.unreadSessions.has(item.id)
    return result
  }
  const { list, row } = await open(page)
  const tab = list.getByRole('button', { name: 'Chats', exact: true })
  await expect(tab).toHaveText('Chats1')
  await expect(tab).toHaveAccessibleDescription('1 unread')
  // The number stays while another view or tab is open.
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await expect(tab).toHaveText('Chats1')
  await tab.click()
  await list.getByLabel('Filter all chats').selectOption('running')
  await expect(tab).toHaveText('Chats1')
  await list.getByLabel('Filter all chats').selectOption('all')
  await list.getByRole('button', { name: /Sort and group chats/ }).click()
  await page.getByRole('menuitem', { name: 'Status filter' }).press('ArrowRight')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Unread (2)' })).toBeVisible()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Working', exact: true })).toBeVisible()
  await shot(page, 'status')
  await page.getByRole('menuitemcheckbox', { name: 'Working', exact: true }).press('Enter')
  await expect(list).toContainText('No chats match these filters.')
  await shot(page, 'empty')
  await list.getByRole('button', { name: 'Clear filters' }).click()
  await expect(row('Poster notes')).toBeVisible()
  await list.getByLabel('Filter all chats').selectOption('attention')
  await expect(list).toContainText('Nothing needs your input')
  await list.getByRole('button', { name: 'Show all chats' }).click()
  await expect(row('Poster notes')).toBeVisible()
  await list.getByLabel('Filter chats by Bot').selectOption({ label: 'Atlas' })
  await expect(list).toContainText('Atlas has no chats yet')
  await list.getByRole('button', { name: 'New chat' }).last().click()
  await expect(page.locator('#composer')).toBeFocused()
})
