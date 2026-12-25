import { writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { services } from './support/services'
test.use({ withAgent: true })

const list = (page: Page) => page.locator('#bot-list')
const bot = (page: Page, id: string) => list(page).locator(`.bot-button[data-profile="${id}"]`)
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const names = (page: Page, block: string) =>
  list(page)
    .locator(block + ' .bot-button')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-profile')))
const hub = (server: Fixture, id: string) =>
  server.profiles.find((p) => p.name === id)!.ui_meta['hermes-bots']
async function act(page: Page, id: string, name: string) {
  await bot(page, id).press('Shift+F10')
  await item(page, name).press('Enter')
}
const section = (name: string) => `.bot-group:has(.group-title button:text-is("${name}"))`

test('pins past six go to a Pinned block, the default Bot moves, unpins and hides, and moves work from the keyboard', async ({
  hq: { page, server, resize },
}) => {
  await resize(1200, 1000)
  await jasper(page)
  // Scout was never placed, so it follows the pins that were.
  for (const id of ['jasper', 'atlas', 'tulip', 'orbit', 'cove', 'sage']) {
    await act(page, id, 'Pin Bot')
    await expect.poll(() => hub(server, id).pinned).toBe(true)
  }
  await expect
    .poll(() => names(page, '.pin-grid'))
    .toEqual(['default', 'jasper', 'atlas', 'tulip', 'orbit', 'cove'])
  const overflow = list(page).locator('section[aria-label="Pinned"]')
  await expect.poll(() => names(page, 'section[aria-label="Pinned"]')).toEqual(['sage', 'scout'])
  await page.locator('.sidebar').screenshot({ path: 'test-results/pinned-overflow.png', scale: 'css' })

  // The ends offer only the move that exists.
  await bot(page, 'default').press('Shift+F10')
  await expect(item(page, 'Move earlier')).toHaveCount(0)
  await item(page, 'Move later').press('Enter')
  await expect
    .poll(() => names(page, '.pin-grid'))
    .toEqual(['jasper', 'default', 'atlas', 'tulip', 'orbit', 'cove'])
  await expect(list(page).locator('[aria-live]').filter({ hasText: 'Hermes, 2 of 8' })).toHaveCount(1)
  await expect(bot(page, 'default')).toBeFocused()
  await act(page, 'sage', 'Move up')
  await expect
    .poll(() => names(page, '.pin-grid'))
    .toEqual(['jasper', 'default', 'atlas', 'tulip', 'orbit', 'sage'])
  await expect(bot(page, 'sage')).toBeFocused()
  await overflow.getByRole('button', { name: 'Pinned', exact: true }).click()
  await expect(bot(page, 'cove')).toHaveCount(0)
  await overflow.getByRole('button', { name: 'Pinned', exact: true }).click()

  await act(page, 'default', 'Unpin Bot')
  await expect.poll(() => hub(server, 'default').pinned).toBe(false)
  await expect.poll(() => names(page, section('Unassigned'))).toContain('default')
  await act(page, 'default', 'Hide from Bots')
  await expect.poll(() => hub(server, 'default').hidden).toBe(true)
  await list(page)
    .getByRole('button', { name: /^Hidden Bots/ })
    .click()
  await expect(list(page).locator('.bot-button[data-hidden][data-profile="default"]')).toBeVisible()
  await bot(page, 'default').press('Shift+F10')
  await expect(item(page, 'Delete Bot…')).toHaveCount(0)
  await item(page, 'Unhide').press('Enter')
  await expect.poll(() => hub(server, 'default').hidden).toBe(false)

  const rows = () => names(page, section('Unassigned'))
  const before = await rows()
  await bot(page, before[0]!).press('Shift+F10')
  await expect(item(page, 'Move up')).toHaveCount(0)
  await item(page, 'Move down').press('Enter')
  await expect.poll(rows).toEqual([before[1], before[0], ...before.slice(2)])
  await page.reload()
  await expect.poll(rows).toEqual([before[1], before[0], ...before.slice(2)])
  await expect
    .poll(() => names(page, '.pin-grid'))
    .toEqual(['jasper', 'atlas', 'tulip', 'orbit', 'sage', 'cove'])
})

test('hiding a pinned Bot offers Undo, which puts its pin back in place', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await act(page, 'jasper', 'Pin Bot')
  await expect.poll(() => names(page, '.pin-grid')).toEqual(['default', 'jasper', 'scout'])
  await act(page, 'jasper', 'Move later')
  await expect.poll(() => names(page, '.pin-grid')).toEqual(['default', 'scout', 'jasper'])
  await act(page, 'scout', 'Hide from Bots')
  const toast = page.locator('.bot-undo')
  await expect(toast).toContainText('Hid “Scout”')
  await expect(toast).toContainText('Find it under Hidden Bots, below your bots.')
  await expect.poll(() => names(page, '.pin-grid')).toEqual(['default', 'jasper'])
  await page.screenshot({ path: 'test-results/bot-undo.png', scale: 'css' })
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(toast).toHaveCount(0)
  await expect.poll(() => names(page, '.pin-grid')).toEqual(['default', 'scout', 'jasper'])
  expect(hub(server, 'scout')).toMatchObject({ hidden: false, pinned: true })
})

test('a pinned Bot or group filed in a section keeps its pin', async ({ hq: { page, server } }) => {
  await jasper(page)
  server.rooms.push({
    room_id: 'book-club',
    name: 'Book club',
    revision: 1,
    latest_seq: 0,
    updated_at: Date.now() / 1000,
    members: ['jasper', 'atlas'].map((profile) => ({
      profile,
      member_id: 'seat-' + profile,
      handle: profile,
      display_name: profile,
    })),
  })
  server.roomLogs.set('book-club', [])
  server.roomDrivers.set('book-club', {
    routing_modes: ['everyone'],
    working: false,
    blocked: false,
    pending_actions: [],
  })
  server.send('default', '', 'groups.changed', { room_ids: ['book-club'] })
  await expect(bot(page, 'room:book-club')).toBeVisible()
  await act(page, 'atlas', 'Move to section')
  await item(page, 'New section').press('Enter')
  await page.getByLabel('Section name').fill('Press room')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(() => names(page, section('Press room'))).toEqual(['atlas'])
  await act(page, 'jasper', 'Pin Bot')
  await act(page, 'room:book-club', 'Pin group')
  await expect
    .poll(() => names(page, '.pin-grid'))
    .toEqual(expect.arrayContaining(['jasper', 'room:book-club']))
  const pins = await names(page, '.pin-grid')
  const file = (id: string) =>
    page.evaluate((id) => {
      const data = new DataTransfer()
      data.setData('application/x-hq-bot', id)
      const target = [...document.querySelectorAll('#bot-list .bot-group')].find((group) =>
        group.querySelector('.group-title')?.textContent?.includes('Press room'),
      )!
      target
        .querySelector('.group-title')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    }, id)
  await file('jasper')
  await expect.poll(() => hub(server, 'jasper').sectionName).toBe('Press room')
  expect(hub(server, 'jasper').pinned).toBe(true)
  await file('room:book-club')
  expect(await names(page, '.pin-grid')).toEqual(pins)
  expect(await names(page, section('Press room'))).toEqual(['atlas'])
  // Unpinned, both are in the section they were dropped on.
  await act(page, 'jasper', 'Unpin Bot')
  await act(page, 'room:book-club', 'Unpin group')
  await expect
    .poll(async () => (await names(page, section('Press room'))).sort())
    .toEqual(['atlas', 'jasper', 'room:book-club'])
  // The menu keeps a group's pin too.
  await act(page, 'room:book-club', 'Pin group')
  await act(page, 'room:book-club', 'Move to section')
  await page.getByRole('menuitemradio', { name: 'Group chats', exact: true }).press('Enter')
  await expect.poll(() => names(page, '.pin-grid')).toContain('room:book-club')
  await act(page, 'room:book-club', 'Unpin group')
  await expect.poll(() => names(page, section('Group chats'))).toEqual(['room:book-club'])
})

test('Delete Bot starts from the row and Bot Info, and its question names the group it leaves', async ({
  hq: { page, server },
}) => {
  services(server, ({ path, method }) => {
    if (method !== 'DELETE' || path !== '/api/profiles/atlas') return 404
    server.profiles = server.profiles.filter((p) => p.name !== 'atlas')
    return { ok: true }
  })
  await jasper(page)
  server.rooms.push({
    room_id: 'book-club',
    name: 'Book club',
    revision: 1,
    latest_seq: 0,
    updated_at: Date.now() / 1000,
    members: ['jasper', 'atlas', 'tulip'].map((profile) => ({
      profile,
      member_id: 'seat-' + profile,
      handle: profile,
      display_name: profile,
    })),
  })
  server.roomLogs.set('book-club', [])
  server.roomDrivers.set('book-club', {
    routing_modes: ['everyone'],
    working: false,
    blocked: false,
    pending_actions: [],
  })
  server.send('default', '', 'groups.changed', { room_ids: ['book-club'] })
  await expect(bot(page, 'room:book-club')).toBeVisible()
  await act(page, 'atlas', 'Delete Bot…')
  const ask = page.getByRole('dialog', { name: 'Delete Atlas?' })
  await expect(ask).toContainText('It leaves the group chat “Book club”.')
  await expect(ask.getByRole('button', { name: 'Delete Bot', exact: true })).toBeDisabled()
  await page.screenshot({ path: 'test-results/delete-bot.png', scale: 'css' })
  await ask.getByRole('button', { name: 'Cancel' }).click()

  await act(page, 'atlas', 'Bot Info')
  await page.getByRole('tab', { name: 'Profile & connections' }).click()
  await page.getByRole('button', { name: 'Delete Bot…', exact: true }).click()
  await expect(ask).toBeVisible()
  await ask.getByRole('textbox').fill('atlas')
  await ask.getByRole('button', { name: 'Delete Bot', exact: true }).click()
  await expect(ask).toHaveCount(0)
  await expect(bot(page, 'atlas')).toHaveCount(0)
  await expect
    .poll(() =>
      server.calls
        .filter((c) => c.method === 'groups.members.update')
        .map((c) => c.params.members.map((m: { profile: string }) => m.profile)),
    )
    .toEqual([['jasper', 'tulip']])
})

/** A drag of files as Finder starts it: no dragstart in the page. */
const drag = (page: Page, selector: string, type: string) =>
  page.evaluate(
    ({ selector, type }) => {
      const data = new DataTransfer()
      data.items.add(new File(['Brass and steel'], 'finishes.txt', { type: 'text/plain' }))
      document
        .querySelector(selector)!
        .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
    },
    { selector, type },
  )

test('files held over a Bot or one of its chats open it, a quick pass does not, and a drop on the row fills its composer', async ({
  hq: { page, server },
}, info) => {
  server.threads.set('atlas-side', [{ row_id: 79, role: 'assistant', text: 'The print run is ready.' }])
  server.titles.set('atlas-side', 'Print run')
  await jasper(page)
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...prefs, botChats: { atlas: 'recent:3' } }))
  })
  await page.reload()
  const title = page.locator('.chat-title')
  const scout = '#bot-list .bot-button[data-profile="scout"]'
  // A drag that is held keeps saying so. One that goes quiet has ended.
  const held = (selector: string, name: string) =>
    expect
      .poll(
        async () => {
          await drag(page, selector, 'dragover')
          return title.textContent()
        },
        { intervals: [100] },
      )
      .toContain(name)
  await expect(bot(page, 'scout')).toBeVisible()
  await expect(title).toContainText('Jasper')
  await drag(page, scout, 'dragover')
  await expect(list(page).locator('[data-file-drop]')).toHaveCount(1)
  await page.screenshot({ path: 'test-results/files-lit.png', scale: 'css' })
  await drag(page, '#composer', 'dragover')
  await drag(page, '#bot-list', 'dragleave')
  await page.evaluate(() =>
    document.querySelector('.side-scroll')!.dispatchEvent(new DragEvent('dragleave', { bubbles: true })),
  )
  await expect(list(page).locator('[data-file-drop]')).toHaveCount(0)
  await page.waitForTimeout(900)
  await expect(title).toContainText('Jasper')
  // A drag from inside HQ never opens a row, and one whose end was lost never blocks the next from Finder.
  await page.evaluate(() =>
    document.querySelector('.side-scroll')!.dispatchEvent(new DragEvent('dragstart', { bubbles: true })),
  )
  await drag(page, scout, 'dragover')
  await expect(list(page).locator('[data-file-drop]')).toHaveCount(0)
  await page.mouse.move(600, 400)
  await held(scout, 'Scout')
  const chat = list(page)
    .getByRole('group', { name: 'Chats under Atlas' })
    .getByRole('button', { name: 'Print run' })
  await expect(chat).toBeVisible()
  await held('#bot-list .bot-children button[title="Print run"]', 'Print run')

  // A file input keeps the file's real path, as a drop from Finder does.
  const path = info.outputPath('finishes.txt')
  await writeFile(path, 'Brass and steel')
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'finder'
    document.body.append(input)
  })
  await page.locator('#finder').setInputFiles(path)
  await page.evaluate((selector) => {
    const data = new DataTransfer()
    data.items.add(document.querySelector<HTMLInputElement>('#finder')!.files![0])
    document
      .querySelector(selector)!
      .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
  }, scout)
  await expect(title).toContainText('Scout')
  await expect(page.locator('.composer')).toContainText('finishes.txt')
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('the line beside chats takes the chosen style and the Bot’s color', async ({
  hq: { page, server, resize },
}) => {
  for (const [id, title] of [
    ['jasper-schedule', 'Rehearsal'],
    ['jasper-side', 'Poster review'],
    ['jasper-more', 'Print run'],
  ]) {
    server.threads.set(id, [{ row_id: 79, role: 'assistant', text: title + ' is ready.' }])
    server.titles.set(id, title)
  }
  await resize(1200, 900)
  await jasper(page)
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...prefs, botChats: { jasper: 'recent:3' } }))
  })
  await page.reload()
  const chats = list(page).getByRole('group', { name: 'Chats under Jasper' })
  await expect(chats).toHaveAttribute('data-line', 'branch')
  await expect(chats.locator('.chat-line')).toHaveCount(await chats.getByRole('button').count())
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  await page
    .getByRole('dialog', { name: 'Settings', exact: true })
    .getByRole('button', { name: 'Appearance', exact: true })
    .click()
  const pick = page.getByRole('combobox', { name: 'Line beside chats' })
  for (const [style, label] of [
    ['arrows', 'Swept Arrows'],
    ['splines', 'Spline Fan'],
    ['quill', 'Tapered Quill'],
    ['dots', 'Metro Track'],
    ['rail', 'Soft Rail'],
    ['line', 'Line'],
    ['dividers', 'Dividers'],
    ['none', 'No Line'],
    ['branch', 'Curved Elbows'],
  ]) {
    await pick.selectOption({ label })
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('hq.settings')!).appearance['hq.bots.chatsUnder.style'],
        ),
      )
      .toBe(style)
    await expect(chats).toHaveAttribute('data-line', style)
  }
  await expect(chats.locator('.chat-line')).toHaveCount(await chats.locator('button').count())
})
