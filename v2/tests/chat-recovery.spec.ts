import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, jasper, otherChats, test, type Fixture } from './support/fixture'

const newChat = async (page: Page) => {
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'New chat' }).click()
}
const tabs = (page: Page) => page.getByRole('group', { name: 'Chat tabs for Jasper' })
const paper = (page: Page) => tabs(page).getByRole('button', { name: /Paper stock/ })
const entry = (page: Page) => page.locator('.bot-entry').filter({ has: page.getByTitle('Jasper', { exact: true }) })
// A reply lands in an open side chat while the main chat is in view.
async function unreadSideChat(page: Page, server: Fixture) {
  server.threads.set('jasper-paper', [{ role: 'assistant', text: 'A fictional note.', row_id: 1 }])
  server.titles.set('jasper-paper', 'Paper stock')
  await jasper(page)
  await paper(page).click()
  await page.locator('#composer').fill('hold paper')
  await page.locator('#composer').press('Enter')
  await expect(paper(page).getByRole('img', { name: 'Working' })).toBeVisible()
  await tabs(page).getByRole('button', { name: /Bot Chat/ }).click()
  server.complete('jasper', 'Stock confirmed.', 'jasper-paper')
  await expect(paper(page).getByRole('img', { name: 'Unread' })).toBeVisible()
  await expect(entry(page)).toHaveClass(/unread/)
}
async function allRead(page: Page) {
  await expect(paper(page).getByRole('img', { name: 'Unread' })).toHaveCount(0)
  await expect(entry(page)).not.toHaveClass(/unread/)
}

test('Try again on an unavailable Bot ends with its error, not an endless spinner', async ({ hq: { page, server, dir } }) => {
  test.skip(process.platform === 'win32', 'Edits the shell script standing in for Hermes')
  const bin = join(dir, 'hermes')
  const script = await readFile(bin, 'utf8')
  await writeFile(bin, script.replace('#!/bin/sh\n', `#!/bin/sh\nif [ -f "${dir}/fail-$2" ]; then echo try >> "${dir}/fail-$2"; exit 1; fi\n`), { mode: 0o700 })
  await writeFile(join(dir, 'fail-atlas'), '')
  server.sockets.get('atlas')!.terminate()
  await page.getByTitle('Atlas', { exact: true }).click()
  const error = page.getByRole('heading', { name: 'Couldn’t open this chat' })
  await expect(error).toBeVisible({ timeout: 20000 })
  const attempts = async () => (await readFile(join(dir, 'fail-atlas'), 'utf8')).length
  const before = await attempts()
  await page.locator('.transcript').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(attempts).toBeGreaterThan(before)
  await page.waitForTimeout(1500)
  await expect(error).toBeVisible()
  await expect(page.locator('.transcript').getByRole('button', { name: 'Try again' })).toBeEnabled()
})

test('a retried or still-sending first message does not return in New chat', async ({ hq: { page, server } }) => {
  await jasper(page)
  const answer = server.answer.bind(server)
  let mode: 'fail' | 'slow' | '' = 'fail'
  server.answer = (profile, method, params) => {
    if (method === 'session.create' && mode === 'fail') {
      mode = ''
      throw Error('Please try again')
    }
    if (method === 'session.create' && mode === 'slow')
      return new Promise((done) => setTimeout(done, 1500)).then(() => answer(profile, method, params))
    return answer(profile, method, params)
  }
  const composer = page.locator('#composer')
  const reply = page.locator('.chat .assistant .bubble').last()
  await newChat(page)
  await composer.fill('Order the brass samples')
  await composer.press('Enter')
  await page.locator('.delivery').getByRole('button', { name: 'Retry' }).click()
  await expect(reply).toHaveText('Received Order the brass samples')
  await newChat(page)
  await expect(composer).toHaveValue('')
  mode = 'slow'
  await composer.fill('Order the oak samples')
  await composer.press('Enter')
  await expect(composer).toHaveValue('')
  await newChat(page)
  await expect(composer).toHaveValue('')
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(2)
  await expect(composer).toHaveValue('')
})

test('a reconnect keeps the earlier group messages already loaded', async ({ hq: { page, server } }) => {
  const room_id = 'studio-room'
  const now = Date.now() / 1000
  server.rooms.push({
    room_id, name: 'Studio group', revision: 1, latest_seq: 300,
    members: ['jasper', 'atlas'].map((profile) => ({ member_id: profile, profile, handle: profile })),
  })
  server.roomLogs.set(room_id, Array.from({ length: 300 }, (_, i) => ({
    kind: 'message.user', actor: { kind: 'user', id: 'reader' }, payload: { text: 'Entry ' + (i + 1) },
    event_id: 'item' + (i + 1), seq: i + 1, created_at: now - 1000 + i,
  })))
  server.roomDrivers.set(room_id, { working: false, pending_actions: [] })
  await page.reload()
  await page.getByTitle('Studio group', { exact: true }).first().click()
  const history = page.locator('.chat .chat-history')
  await expect(history).toHaveAttribute('data-groups', '180')
  await page.locator('.transcript').evaluate((el) => { el.scrollTop = 0 })
  await expect(history).toHaveAttribute('data-groups', '300')
  const reads = () => server.calls.filter((c) => c.method === 'groups.log').length
  const before = reads()
  server.sockets.get('default')!.terminate()
  await expect.poll(reads, { timeout: 20000 }).toBeGreaterThan(before)
  await page.waitForTimeout(500)
  await expect(history).toHaveAttribute('data-groups', '300')
})

test('Mark as read in the Bot menu clears a side chat', async ({ hq: { page, server } }) => {
  await unreadSideChat(page, server)
  await page.getByTitle('Jasper', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mark as read', exact: true }).click()
  await allRead(page)
})

test('Mark as read in Sessions clears the tab and the sidebar', async ({ hq: { page, server } }) => {
  await unreadSideChat(page, server)
  server.unreadSessions.add('jasper-paper')
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await otherChats(page).getByRole('button', { name: 'Session actions' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Mark as read', exact: true }).press('Enter')
  await expect.poll(() => server.unreadSessions.has('jasper-paper')).toBe(false)
  await allRead(page)
})

test('opening a message from Search marks its chat read', async ({ hq: { page, server } }) => {
  await unreadSideChat(page, server)
  await page.getByRole('button', { name: 'Search', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Search' })
  await dialog.getByRole('combobox').fill('Stock confirmed')
  await dialog.getByRole('option').filter({ hasText: 'Stock confirmed' }).first().click()
  await expect(paper(page)).toHaveAttribute('aria-current', 'true')
  await allRead(page)
})

test('Files opens what it lists for the current chat, and a live reply opens a file beside its project', async ({
  hq: { page, dir, server },
}) => {
  const path = join(dir, 'report.md')
  await writeFile(path, '# Report body')
  await writeFile(join(dir, 'notes.md'), '# Live body')
  server.projectFolders.set('jasper-main', { cwd: dir })
  const rows = server.threads.get('jasper-main')!
  const time = rows.at(-1)!.timestamp
  const result = JSON.stringify({ bytes_written: 13, path })
  rows.push(
    { role: 'assistant', text: '', content: '', row_id: 900, timestamp: time + 1,
      tool_calls: [{ id: 'c1', function: { name: 'write_file', arguments: JSON.stringify({ path }) } }] },
    { role: 'tool', name: 'write_file', tool_call_id: 'c1', text: result, content: result, row_id: 901, timestamp: time + 2 },
    { role: 'assistant', text: 'I saved it to ' + path + ' for you.', content: 'I saved it to ' + path + ' for you.', row_id: 902, timestamp: time + 3 },
  )
  await jasper(page)
  server.complete('jasper', 'Here it is.\n\nMEDIA:notes.md')
  const viewer = page.locator('.file-dialog')
  await page.locator('.message .file-chip button').filter({ hasText: 'notes.md' }).press('Enter')
  await expect(viewer).toContainText('Live body')
  await page.keyboard.press('Escape')
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  const library = page.locator('.workspace-files')
  await library.getByLabel('File scope').selectOption('current')
  await library.getByRole('button', { name: /report\.md/ }).click()
  await expect(viewer).toContainText('Report body')
  await page.keyboard.press('Escape')
  await library.getByRole('button', { name: /notes\.md/ }).click()
  await expect(viewer).toContainText('Live body')
})
