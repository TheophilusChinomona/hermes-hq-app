import type { Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { fakeInput } from './support/fake-input'
import { openViewer } from './support/viewer'

const bot = (page: Page, id: string) => page.locator(`#bot-list .bot-button[data-profile="${id}"]`)
const choice = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const cards = (page: Page) =>
  page.evaluate(
    () =>
      (JSON.parse(localStorage.getItem('hq.settings') || '{}').quickBoard?.tiles ?? []) as Record<
        string,
        unknown
      >[],
  )
async function menu(page: Page, id: string, name: string) {
  await bot(page, id).click({ button: 'right' })
  await choice(page, name).click()
}
async function room(page: Page, server: Fixture, room_id: string, name: string, members: string[]) {
  server.rooms.push({
    room_id,
    name,
    revision: 1,
    latest_seq: 0,
    updated_at: Date.now() / 1000,
    members: members.map((profile) => ({
      profile,
      member_id: 'seat-' + profile,
      handle: profile,
      display_name: profile,
    })),
  })
  server.roomLogs.set(room_id, [])
  server.roomDrivers.set(room_id, {
    routing_modes: ['everyone'],
    working: false,
    blocked: false,
    pending_actions: [],
  })
  server.send('default', '', 'groups.changed', { room_ids: [room_id] })
  await expect(bot(page, 'room:' + room_id)).toBeVisible()
}
const updates = (server: Fixture) =>
  server.calls
    .filter((c) => c.method === 'groups.members.update')
    .map((c) => [c.params.room_id, c.params.members.map((m: { profile: string }) => m.profile)])

test('a Bot, a group, a chat and a job go to Favorites from their own menus, and come off again', async ({
  hq: { page, server },
}) => {
  server.threads.set('jasper-label', [{ role: 'assistant', text: 'The proof is ready.', row_id: 1 }])
  server.titles.set('jasper-label', 'Label review')
  await jasper(page)
  await room(page, server, 'book-club', 'Book club', ['jasper', 'atlas'])
  const toggle = async (open: () => Promise<unknown>, card: Record<string, unknown>) => {
    await open()
    await choice(page, 'Add to Favorites').click()
    await expect(page.getByRole('status').filter({ hasText: 'Added to Favorites' })).toBeVisible()
    await expect.poll(() => cards(page)).toMatchObject([card])
    await open()
    await choice(page, 'Remove from Favorites').click()
    await expect.poll(() => cards(page)).toEqual([])
  }
  await toggle(() => bot(page, 'atlas').click({ button: 'right' }), {
    kind: 'bot-card',
    bot: 'atlas',
    wide: true,
    pageId: 'main',
  })
  await toggle(() => bot(page, 'room:book-club').click({ button: 'right' }), {
    kind: 'group-chat',
    roomName: 'Book club',
  })

  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  const chat = page
    .locator('#session-list')
    .getByRole('button', { name: /^Label review/ })
    .first()
  await toggle(() => chat.click({ button: 'right' }), {
    kind: 'chat-session',
    bot: 'jasper',
    sessionId: 'jasper-label',
    sessionTitle: 'Label review',
  })

  await rail.getByRole('button', { name: 'Jobs', exact: true }).click()
  await page.getByRole('combobox', { name: 'Workspace Bot' }).selectOption('jasper')
  const job = page.locator('.jobs-workspace .job-summary').filter({ hasText: 'Morning briefing' })
  await toggle(() => job.click({ button: 'right' }), { kind: 'job-card', job: 'jasper|studio-0', wide: true })
  await job.click()
  const open = page.locator('.jobs-workspace .job').filter({ hasText: 'Morning briefing' })
  await open.getByRole('button', { name: 'Add to Favorites' }).click()
  await expect(open.getByRole('button', { name: 'Remove from Favorites' })).toBeVisible()
  await expect.poll(() => cards(page)).toMatchObject([{ kind: 'job-card', job: 'jasper|studio-0' }])

  // The menu never runs or removes a job by itself. It opens the job at its question.
  const before = server.calls.length
  await job.click({ button: 'right' })
  await page.screenshot({ path: 'test-results/job-menu.png', scale: 'css' })
  await choice(page, 'Remove').click()
  await expect(open.getByRole('button', { name: 'Confirm removal' })).toBeVisible()
  expect(
    server.calls.slice(before).filter((c) => c.method === 'cron.manage' && c.params.action !== 'list'),
  ).toEqual([])
})

test('Bots are found by every word, by their last message and while hidden', async ({ hq: { page } }) => {
  // The field above the list is a device setting: Settings, Quick actions by page.
  await page.evaluate(() => {
    localStorage.setItem('hq.showInputOutsideChats', 'true')
    localStorage.setItem('hq.pageQuickAction.bots', 'search')
  })
  await page.reload()
  await jasper(page)
  const search = page.locator('#bot-list').getByRole('searchbox', { name: 'Search Bots' })
  const names = page.locator('#bot-list .side-scroll .bot-button')
  await search.fill('TRIP scöut')
  await expect(names).toHaveCount(1)
  await expect(names).toHaveAttribute('data-profile', 'scout')
  await search.fill('scout nowhere')
  await expect(page.locator('.bot-filter-empty')).toHaveText('No bot matches “scout nowhere”.')
  await search.fill('')
  await menu(page, 'scout', 'Hide from Bots')
  await search.fill('scout')
  await expect(bot(page, 'scout')).toBeVisible()
  await search.fill('')

  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const palette = dialog(page, 'Search')
  await palette.getByRole('combobox').fill('trip options')
  await expect(palette.getByRole('option', { name: /Scout/ }).first()).toBeVisible()
  await palette.getByRole('option', { name: /Scout/ }).first().press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Scout')
})

test('an empty Bots list says why and offers the way out', async ({ hq: { page, server } }) => {
  await jasper(page)
  const empty = page.locator('#bot-list .roster-empty')
  await page.getByRole('button', { name: 'Filter and sort Bots', exact: true }).click()
  await choice(page, 'Show').click()
  await page.getByRole('menuitemradio', { name: 'Group chats', exact: true }).click()
  await expect(empty.getByRole('heading', { name: 'No Group Chats' })).toBeVisible()
  await expect(page.locator('#bot-list')).not.toContainText('No Bots match these filters.')
  await page.screenshot({ path: 'test-results/roster-empty.png', scale: 'css' })
  await empty.getByRole('button', { name: 'New Group Chat' }).click()
  await expect(page.locator('.group-editor').getByLabel('Group name')).toBeVisible()

  for (const p of server.profiles) p.ui_meta['hermes-bots'].hidden = true
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...prefs, collapsed: ['Hidden Bots'] }))
  })
  await page.reload()
  await expect(empty.getByRole('heading', { name: 'All Bots Are Hidden' })).toBeVisible()
  await page.screenshot({ path: 'test-results/roster-hidden.png', scale: 'css' })
  await empty.getByRole('button', { name: 'Show Hidden Bots' }).click()
  await expect(empty).toHaveCount(0)
  await expect(bot(page, 'atlas')).toBeVisible()
})

test('a list that cannot refresh says so above the Bots, and Try Again clears it', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const note = page.locator('#bot-list .roster-note')
  await expect(note).toHaveCount(0)
  server.offline = true
  await page.reload()
  await expect(note).toContainText('Showing the', { timeout: 20000 })
  await expect(note).toContainText('list')
  await expect(bot(page, 'atlas')).toBeVisible()
  await page.screenshot({ path: 'test-results/roster-note.png', scale: 'css' })
  server.offline = false
  await note.getByRole('button', { name: 'Try Again' }).click()
  await expect(note).toHaveCount(0)
  await expect(bot(page, 'atlas')).toBeVisible()
})

test('Talk and Memo start from a Bot’s row and from Bot Info, in that Bot’s chat', async ({
  hq: { page, app },
}) => {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await fakeInput(page)
  await jasper(page)
  await menu(page, 'atlas', 'Memo')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(dialog(page, 'Voice memo')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'Voice memo')).toHaveCount(0)
  await menu(page, 'jasper', 'Talk')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  const talk = page.locator('.composer-container').getByRole('group', { name: 'Voice chat', exact: true })
  await expect(talk).toContainText('Jasper')
  await talk.getByRole('button', { name: 'End call' }).click()
  await expect(talk).toHaveCount(0)

  await menu(page, 'atlas', 'Bot Info')
  const info = page.locator('.manage-actions')
  await expect(info.getByRole('button', { name: 'Talk', exact: true })).toBeEnabled()
  await page.screenshot({ path: 'test-results/bot-info-actions.png', scale: 'css' })
  await info.getByRole('button', { name: 'Memo', exact: true }).click()
  await expect(dialog(page, 'Voice memo')).toBeVisible()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
})

test('Add to Group switches one group at a time, keeps two members, and leaves every group after asking', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await room(page, server, 'book-club', 'Book club', ['jasper', 'atlas'])
  await room(page, server, 'garden', 'Garden', ['scout', 'atlas'])
  await menu(page, 'jasper', 'Add to Group Chat…')
  const groups = dialog(page, 'Jasper · Groups')
  const club = groups.getByRole('switch', { name: 'Book club' }),
    garden = groups.getByRole('switch', { name: 'Garden' })
  await expect(club).toBeChecked()
  await expect(club).toBeDisabled()
  await expect(groups).toContainText('Needs at least 2 bots')
  await expect(garden).not.toBeChecked()
  await page.screenshot({ path: 'test-results/add-to-group.png', scale: 'css' })
  await garden.click()
  await expect(garden).toBeChecked()
  expect(updates(server)).toEqual([['garden', ['scout', 'atlas', 'jasper']]])
  await garden.click()
  await expect(garden).not.toBeChecked()
  expect(updates(server)).toHaveLength(2)
  await groups.getByRole('button', { name: 'Done' }).click()

  await menu(page, 'scout', 'Add to Group Chat…')
  const scout = dialog(page, 'Scout · Groups')
  await scout.getByRole('switch', { name: 'Book club' }).click()
  await expect(scout.getByRole('switch', { name: 'Book club' })).toBeChecked()
  // Garden is down to two, so leaving everything is not offered.
  await expect(scout.getByRole('button', { name: 'Remove from All Group Chats' })).toHaveCount(0)
  await scout.getByRole('button', { name: 'Done' }).click()
  await menu(page, 'jasper', 'Add to Group Chat…')
  await expect(club).toBeEnabled()
  await groups.getByRole('button', { name: 'Remove from All Group Chats' }).click()
  const ask = dialog(page, 'Remove Jasper from all group chats?')
  await expect(ask).toContainText('The group chats and their history are kept.')
  const before = updates(server).length
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(updates(server)).toHaveLength(before)
  await groups.getByRole('button', { name: 'Remove from All Group Chats' }).click()
  await ask.getByRole('button', { name: 'Remove from All Group Chats' }).click()
  await expect(club).not.toBeChecked()
  expect(updates(server).at(-1)).toEqual(['book-club', ['atlas', 'scout']])
  await groups.getByRole('button', { name: 'New Group Chat' }).click()
  await expect(page.locator('.group-editor').getByLabel('Group name')).toBeVisible()
  await expect(
    page.locator('.group-editor').getByRole('button', { name: 'Jasper', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
})

test('Duplicate Bot opens from a row and from Bot Info for that Bot', async ({ hq: { page } }) => {
  await jasper(page)
  await menu(page, 'atlas', 'Duplicate Bot')
  const copy = page.getByRole('dialog', { name: /^Duplicate/ })
  await expect(copy).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(copy).toHaveCount(0)
  await menu(page, 'atlas', 'Bot Info')
  await page.getByRole('tab', { name: 'Profile & connections' }).click()
  await page.getByRole('button', { name: 'Duplicate Bot', exact: true }).click()
  await expect(copy).toBeVisible()
})

test.describe('live viewers', () => {
  test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
  test.use({ withAgent: true })
  test('a Bot’s browser and screen open from its row and Bot Info without opening its chat', async ({
    hq: { page, app, server },
  }) => {
    await jasper(page)
    server.display.mode = 'mac'
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1
    })
    const browser = await openViewer(app, page, 'watchBrowser', () => menu(page, 'atlas', 'Watch browser'))
    await expect(browser.getByRole('dialog', { name: 'Watch Atlas’s browser' })).toBeVisible()
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    await browser.close()
    await menu(page, 'atlas', 'Bot Info')
    const screen = await openViewer(app, page, 'screen', () =>
      page.locator('.manage-actions').getByRole('button', { name: 'View screen' }).click(),
    )
    await expect(screen.locator('.screen-dialog')).toBeVisible()
  })
})
