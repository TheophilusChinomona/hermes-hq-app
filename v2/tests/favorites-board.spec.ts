import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import { pluginName } from '../src/shared/checkins'
import { answer } from './support/answer'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { button, card, dialog, favorites, item, pinned, seed, sent, stored } from './support/favorites'
import { services } from './support/services'

test.use({ withAgent: true })
const base = '/api/plugins/' + pluginName
const pages = (page: Parameters<typeof favorites>[0]) =>
  page.evaluate(() =>
    (JSON.parse(localStorage.getItem('hq.settings')!).quickBoard.pages as { id: string }[]).map((p) => p.id),
  )

test('the Proactivity card turns on after a review, lists what waits, settles it and takes back Not This', async ({
  hq: { page, server, resize },
}, info) => {
  const settings: Record<string, unknown> = { enabled: false }
  const tasks = [
    {
      card_id: 't1',
      status: 'pending',
      title: 'Draft the outline',
      source: 'Your chat',
      action_prompt: 'Write a first outline',
    },
    { card_id: 't2', status: 'pending', title: 'Compare papers', source: 'Notes' },
  ]
  let finds = [{ id: 'f1', title: 'Order form due', tier: 2 }]
  let loops = [{ id: 'l1', title: 'Send the proofs', due_at: '2020-01-01T09:00:00Z' }]
  const states: Record<string, string> = {}
  const calls = services(server, ({ path, method, body, profile }) => {
    if (!path.startsWith(base) || profile !== 'jasper') return 404
    const at = path.slice(base.length)
    if (at === '/overview')
      return {
        status: {
          version: '0.8.0-beta.3',
          timezone: 'UTC',
          settings,
          next_checkin: { at: new Date(Date.now() + 26 * 3600_000).toISOString() },
          counts: {
            pending_tasks: tasks.filter((t) => t.status === 'pending').length,
            waiting_offers: finds.length,
            open_loops: loops.length,
          },
        },
        deck_tasks: tasks,
        pending_offers: finds,
        loops,
      }
    if (at === '/settings' && method === 'PATCH') {
      Object.assign(settings, body)
      return { ok: true, first_scan_started: true }
    }
    if (at === '/status') return { version: '0.8.0-beta.3', deckCards: true, deckCardsShown: true }
    if (at === '/tasks/states') return { states }
    if (at === '/tasks/t2/hide') {
      states.t2 = 'hidden'
      tasks[1].status = 'hidden'
      return { ok: true }
    }
    if (at === '/tasks/t2/unhide') {
      delete states.t2
      tasks[1].status = 'pending'
      return { ok: true, task: { status: 'pending' } }
    }
    if (at === '/tasks/t1/start') {
      states.t1 = 'started'
      return { ok: true }
    }
    if (at === '/loops/l1' && method === 'PATCH') {
      loops = []
      return { ok: true }
    }
    if (at === '/offers/f1/respond') {
      finds = []
      return { ok: true }
    }
    return 404
  })
  await resize(1320, 860)
  await jasper(page)
  await seed(page, [item('proactivity', 'Studio check-ins', { size: 'large', wide: true })])
  const panel = card(page, 'Studio check-ins')
  await expect(panel).toContainText('Proactivity Is Off')
  await button(panel, 'Turn On').click()
  const review = dialog(page, 'Turn On Proactivity for Jasper?')
  await expect(review).toContainText('It only reads; it never sends, books or changes anything for you.')
  await button(review, 'Cancel').click()
  expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  await button(panel, 'Turn On').click()
  await button(review, 'Turn On').click()
  await expect(panel).toContainText('It’s reading your recent chats now. Nothing is sent.')
  expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ enabled: true }])
  await expect(panel).toContainText('@jasper · 3 waiting · 1 open')
  await expect(panel).toContainText(/Next check-in (tomorrow|\w+day), /)
  await expect(panel.locator('.qa-checkin')).toHaveCount(4)
  await expect(panel.locator('.qa-checkin').nth(2)).toContainText('Time-sensitive')
  await expect(panel.locator('.qa-checkin').nth(3)).toContainText('Overdue')
  await panel.screenshot({ path: info.outputPath('card.png'), scale: 'css' })
  await button(panel, 'Not This · Compare papers').click()
  await expect(panel).toContainText('Hidden · Fewer like this')
  await expect(panel.locator('.qa-checkin')).toHaveCount(3)
  await button(panel, 'Undo').click()
  await expect(panel.locator('.qa-checkin')).toHaveCount(4)
  await button(panel, 'Done Send the proofs').click()
  await expect(panel).not.toContainText('Send the proofs')
  await panel.getByText('Order form due').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Not This' }).click()
  await expect(panel).not.toContainText('Order form due')
  finds = [
    { id: 'f2', title: 'Reply ready', tier: 1, draft_content: 'Dear studio' } as (typeof finds)[number],
  ]
  await button(favorites(page), 'Refresh cards').click()
  // A draft that was never in the chat is not looked for there.
  await button(panel, 'Open Reply ready').click()
  await expect(dialog(page, 'Settings')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(
    calls.filter((c) => c.path.includes('/loops/') || c.path.includes('/offers/')).map((c) => c.body),
  ).toEqual([{ status: 'resolved' }, { action: 'dismiss' }])
  expect(sent(server)).toEqual([])
  const axe = await new AxeBuilder({ page }).setLegacyMode().include('.quick-actions').analyze()
  expect(axe.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([])
  await button(panel, 'Start Draft the outline').click()
  await expect
    .poll(() => sent(server))
    .toEqual([
      ['jasper', '[Hermes HQ proactive t1: start]\nDraft the outline\n[Plan: Write a first outline]'],
    ])
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(page.getByText('Start · Draft the outline')).toBeVisible()
})

test('a Bot without the plugin is offered setup, not an error', async ({ hq: { page, server } }) => {
  services(server, () => 404)
  await jasper(page)
  await seed(page, [item('proactivity', 'Check-ins', { size: 'wide' })])
  await expect(card(page, 'Check-ins')).toContainText('Not Installed')
  await button(card(page, 'Check-ins'), 'Set Up Proactivity').click()
  await expect(dialog(page, 'Settings')).toBeVisible()
})

test('pages move by menu and drag, search finds other pages, and page keys add, search and open', async ({
  hq: { page },
}) => {
  await jasper(page)
  await seed(
    page,
    [
      item('page', 'Star Map', { page: 'star-map' }),
      { ...item('page', 'Away board', { page: 'kanban' }), pageId: 'late' },
    ],
    { quickPage: 'proof' },
  )
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings')!)
    p.quickBoard.pages.push({ id: 'late', name: 'Late', symbol: 'heart.fill' })
    localStorage.setItem('hq.settings', JSON.stringify(p))
  })
  await page.reload()
  await pinned(page)
  const panel = favorites(page)
  await button(panel, 'Late').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move Right' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Move Left' }).click()
  await expect.poll(() => pages(page)).toEqual(['main', 'late', 'proof'])
  await button(panel, 'Late').dragTo(button(panel, 'Proofs'))
  await expect.poll(() => pages(page)).toEqual(['main', 'proof', 'late'])
  await button(panel, 'Home').press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: /Move/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+Alt+KeyF')
  const search = panel.getByRole('searchbox', { name: 'Search Favorites' })
  await expect(search).toBeFocused()
  await page.keyboard.type('away')
  await expect(panel.getByRole('article')).toHaveCount(1)
  await expect(card(page, 'Away board')).toContainText('On Late')
  // A card of another page works from the results.
  await page.keyboard.press('ControlOrMeta+Alt+Digit1')
  await expect(page.getByRole('main', { name: 'Kanban' })).toBeVisible()
  await pinned(page)
  await page.keyboard.press('ControlOrMeta+KeyD')
  await expect(dialog(page, 'Add to Favorites')).toBeVisible()
  // Keys stay with the open sheet.
  await page.keyboard.press('ControlOrMeta+Alt+Digit1')
  await expect(dialog(page, 'Add to Favorites')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Alt+Digit1')
  await expect(page.locator('dialog[open]')).toContainText('Star Map')
})

test('a corner resizes a card, Escape gives up, and a Bot face replaces the icon', async ({
  hq: { page, resize },
}, info) => {
  await resize(1320, 860)
  await jasper(page)
  await seed(page, [item('new-chat', 'Ask away'), item('usage', 'Usage')])
  const panel = favorites(page)
  await button(card(page, 'Ask away'), 'Edit Ask away').click()
  const editor = page.locator('dialog.qa-dialog')
  await editor.getByLabel('Use Bot Face').check()
  await button(editor, 'Save action').click()
  await expect(button(card(page, 'Ask away'), 'Ask away').locator('svg, img, canvas').first()).toBeVisible()
  await expect.poll(async () => (await stored(page))[0].showAvatar).toBe(true)
  await card(page, 'Ask away').screenshot({ path: info.outputPath('face.png'), scale: 'css' })
  await button(panel, 'Arrange').click()
  const corner = button(panel, 'Resize Usage')
  const box = (await card(page, 'Usage').boundingBox())!
  async function drag(x: number, y: number, end: () => Promise<void>) {
    const at = (await corner.boundingBox())!
    await page.mouse.move(at.x + 10, at.y + 10)
    await page.mouse.down()
    await page.mouse.move(at.x + 10 + x, at.y + 10 + y, { steps: 4 })
    await end()
  }
  await drag(box.width * 0.5, 0, async () => {
    await expect(card(page, 'Usage')).toHaveAttribute('data-size', 'wide')
    await page.keyboard.press('Escape')
    await page.mouse.up()
  })
  await expect(card(page, 'Usage')).toHaveAttribute('data-size', 'small')
  await drag(box.width * 0.5, box.height * 0.6, () => page.mouse.up())
  await expect.poll(async () => (await stored(page))[1].size).toBe('large')
  await corner.press('ArrowUp')
  await expect(card(page, 'Usage')).toHaveAttribute('data-size', 'wide')
  await button(panel, 'Done').click()
  await expect(corner).toHaveCount(0)
})

test('the gallery previews cards, adds one at once, and a layout replaces the page with Undo', async ({
  hq: { page, resize },
}, info) => {
  await resize(1320, 860)
  await jasper(page)
  await seed(page, [item('search', 'Old search'), { ...item('search', 'Kept'), pageId: 'main' }])
  const panel = favorites(page)
  await button(panel, 'Add action').click()
  const gallery = dialog(page, 'Add to Favorites')
  await expect(gallery.locator('.qa-preview').first()).toBeVisible()
  await expect(gallery.getByText('Ask a bot right on Favorites')).toBeVisible()
  await expect(button(gallery, 'Add Goal')).toHaveCount(0)
  await gallery.screenshot({ path: info.outputPath('gallery.png'), scale: 'css' })
  await button(gallery, 'Add Bot Status').click()
  await expect(gallery).toHaveCount(0)
  await expect(card(page, 'Jasper')).toBeVisible()
  await button(panel, 'Favorites Options').click()
  await page.getByRole('menuitem', { name: 'Starter Layouts…' }).click()
  const layouts = dialog(page, 'Starter Layouts')
  await expect(layouts.getByRole('switch', { name: 'Replace Current Page' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await layouts.screenshot({ path: info.outputPath('layouts.png'), scale: 'css' })
  await layouts.getByRole('button', { name: 'Builder & Ops' }).click()
  await expect(card(page, 'Old search')).toHaveCount(0)
  await expect(card(page, 'Upcoming Jobs')).toBeVisible()
  expect((await stored(page)).some((a) => a.name === 'Kept')).toBe(true)
  await button(panel, 'Undo').click()
  await expect(card(page, 'Old search')).toBeVisible()
  await expect(card(page, 'Upcoming Jobs')).toHaveCount(0)
  expect((await stored(page)).map((a) => a.name)).toEqual(['Old search', 'Kept', 'Jasper'])
  await button(panel, 'Add action').click()
  await gallery.getByRole('searchbox').fill('no such thing')
  await expect(gallery).toContainText('match “no such thing”')
})

test('This Gateway Only hides cards of other gateways on this Mac until they are asked for', async ({
  hq: { page },
}) => {
  await jasper(page)
  await seed(page, [
    item('search', 'Here'),
    item('send', 'Elsewhere', { gatewayId: 'https://example.invalid|two', message: 'Hi' }),
    item('open-chat', 'Missing Bot', { bot: 'wren' }),
  ])
  const panel = favorites(page)
  await expect(panel.getByRole('article')).toHaveCount(3)
  await button(panel, 'Favorites Options').click()
  await page.getByRole('menuitemcheckbox', { name: 'This Gateway Only' }).click()
  await expect(panel.getByRole('article')).toHaveCount(1)
  await page.reload()
  await pinned(page)
  await expect(panel.getByRole('article')).toHaveCount(1)
  await button(panel, 'Show all cards').click()
  await expect(panel.getByRole('article')).toHaveCount(3)
  expect(await stored(page)).toHaveLength(3)
})

function board(server: Fixture, dir: string, names: string[]) {
  const pins = names.map((title) => ({
    id: 'jasper\u001f' + join(dir, title + '.html'),
    kind: 'file',
    profile: 'jasper',
    title,
    value: join(dir, title + '.html'),
    label: title + '.html',
    sessionId: 'jasper-main',
    sessionTitle: 'Studio chat',
    pinnedAt: 1,
  }))
  server.profiles[0].ui_meta['hermes-hq-sync.pins'] = {
    v: 1,
    at: 5,
    by: 'Studio',
    data: { pages: [{ id: 'main', name: 'Main' }], pins },
  }
}

test('a tile joins and leaves Favorites from its own menu, and Return opens the first tile found', async ({
  hq: { page, server, dir },
}) => {
  board(server, dir, ['Paper stock', 'Print progress'])
  await writeFile(join(dir, 'Print progress.html'), '<strong>Fictional</strong>')
  await jasper(page)
  await button(page.locator('.place-bar'), 'More').click()
  await button(page.getByRole('group', { name: 'More destinations' }), 'Tiles').click()
  const tiles = page.locator('.tiles-workspace')
  const options = tiles
    .getByRole('button', { name: /options.*Print progress|Print progress.*options/i })
    .first()
  await options.click()
  await page.getByRole('menuitem', { name: 'Add to Favorites' }).click()
  await expect
    .poll(async () => (await stored(page)).map((a) => [a.kind, a.name, a.pinName]))
    .toEqual([['dashboard-tile', 'Print progress', 'Print progress']])
  await options.click()
  await page.getByRole('menuitem', { name: 'Remove from Favorites' }).click()
  await expect.poll(async () => (await stored(page)).length).toBe(0)
  await button(tiles, 'Search all tiles').click()
  const search = tiles.getByRole('searchbox', { name: 'Search all tiles' })
  await search.press('Enter')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await search.fill('progress')
  await expect(tiles.locator('[data-first-match]')).toHaveCount(1)
  await search.press('Enter')
  await expect(dialog(page, 'Print progress')).toBeVisible()
})

test('a tile described from Favorites opens a draft and comes back to that page once it is made', async ({
  hq: { page, server, dir },
}) => {
  board(server, dir, [])
  const made = join(dir, 'Reading.html')
  await writeFile(made, '<strong>Pages read</strong>')
  await jasper(page)
  await seed(page, [item('search', 'Here')])
  await button(favorites(page), 'Favorites Options').click()
  await page.getByRole('menuitem', { name: 'Build Custom Tile…' }).click()
  const editor = dialog(page, 'Add Tile')
  await editor.getByLabel('What should this tile show?').fill('Pages read each day')
  await editor.getByLabel('Tile size').selectOption('medium')
  await button(editor, 'Review in chat').click()
  const composer = page.locator('#composer')
  await expect(composer).toHaveValue(/Pages read each day[\s\S]*Tile request /)
  expect(sent(server)).toEqual([])
  // The fixture leaves this turn open for the reply below.
  await composer.fill('hold ' + (await composer.inputValue()))
  await composer.press('Enter')
  await expect.poll(() => sent(server).length).toBe(1)
  const { profile, params } = server.calls.find((c) => c.method === 'prompt.submit')!
  server.complete(profile, 'Here it is.\nMEDIA: ' + made, params.session_id as string)
  await page.locator('.tile-delivery').getByRole('button', { name: 'Add to Favorites' }).click()
  await expect(favorites(page)).toBeVisible()
  await expect(button(favorites(page), 'Proofs')).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(async () => (await stored(page)).slice(1))
    .toMatchObject([{ kind: 'dashboard-tile', name: 'Reading', wide: true, pageId: 'proof' }])
})

test('Return opens the first Bot, page and app that a page search finds', async ({ hq: { page } }) => {
  await page.evaluate(() => {
    localStorage.setItem('hq.showInputOutsideChats', 'true')
    localStorage.setItem('hq.pageQuickAction.bots', 'search')
  })
  await page.reload()
  await jasper(page)
  const bots = page.locator('#bot-list')
  const find = bots.getByRole('searchbox')
  await find.fill('atl')
  await expect(bots.locator('[data-first-match]')).toHaveCount(1)
  await find.press('Enter')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await find.fill('')
  await expect(bots.locator('[data-first-match]')).toHaveCount(0)
  await button(page.locator('.place-bar'), 'More').click()
  const more = page.getByRole('group', { name: 'More destinations' })
  await more.getByRole('searchbox').fill('favor')
  await expect(more.locator('[data-first-match]')).toHaveText(/Favorites/)
  await more.getByRole('searchbox').press('Enter')
  await expect(favorites(page)).toBeVisible()
  await button(page.locator('.place-bar'), 'More').click()
  await more.getByRole('searchbox').fill('')
  await button(more, 'Connect Apps').click()
  const apps = dialog(page, 'Connect Apps')
  const query = apps.getByRole('searchbox', { name: 'Search all apps' })
  await query.fill('git')
  const first = apps.locator('[data-first-match] strong')
  await expect(first).toBeVisible()
  const name = await first.innerText()
  await query.press('Enter')
  await expect(button(apps, 'Back to apps')).toBeVisible()
  await expect(apps).toContainText(name)
})

test('a goal and a task list join and leave Favorites from a right-click, and lead layouts with the goal', async ({
  hq: { app, page, resize },
}) => {
  const list = {
    rev: 1,
    enabled: true,
    tasks: [],
    settings: { goals: true },
    sections: [{ id: 'errands', name: 'Errands' }],
    goals: [
      {
        id: 'g1',
        rev: 1,
        title: 'Read twelve books',
        status: 'active',
        why: '',
        due: '',
        lead: '',
        helpers: [],
        milestones: [],
        log: [],
        stands: '',
        measure: null,
        review: null,
        adds: 'ask',
        known_to_all: true,
      },
    ],
  }
  await answer(app, page, 'tasks', list)
  await resize(1320, 860)
  await jasper(page)
  await button(page.locator('.place-bar'), 'More').click()
  await button(page.getByRole('group', { name: 'More destinations' }), 'Tasks').click()
  const views = page.getByRole('group', { name: 'Task views' })
  await button(views, 'Errands').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to Favorites' }).click()
  await expect
    .poll(async () => (await stored(page)).at(-1))
    .toMatchObject({
      kind: 'tasks',
      name: 'Errands',
      taskView: 'list:errands',
      taskViewName: 'Errands',
      wide: true,
    })
  await button(views, 'Errands').press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Remove from Favorites' }).click()
  await expect.poll(async () => (await stored(page)).length).toBe(0)
  await button(views, 'Goals').click()
  const goal = page.getByRole('button', { name: /Read twelve books/ })
  await goal.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to Favorites' }).click()
  await expect
    .poll(async () => (await stored(page)).at(-1))
    .toMatchObject({ kind: 'goal', name: 'Read twelve books', goalId: 'g1', wide: true })
  await goal.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Remove from Favorites' })).toBeVisible()
  await page.keyboard.press('Escape')
  await seed(page, [item('search', 'Old search')])
  await button(favorites(page), 'Add action').click()
  const gallery = dialog(page, 'Add to Favorites')
  await expect(gallery.locator('.qa-preview').filter({ hasText: 'Read twelve books' })).toHaveCount(1)
  await gallery.getByRole('button', { name: 'Daily Focus' }).click()
  await expect(card(page, 'Old search')).toBeVisible()
  await expect(card(page, 'Read twelve books')).toBeVisible()
  // Cards made in the iPhone gallery name no gateway. Only the lists here tell that they belong elsewhere.
  await seed(
    page,
    [
      item('goal', 'Here', { goalId: 'g1' }),
      item('goal', 'Other goal', { goalId: 'g9' }),
      item('tasks', 'My errands', { taskView: 'list:errands' }),
      item('tasks', 'Other list', { taskView: 'list:gone' }),
    ],
    {},
    false,
  )
  await button(favorites(page), 'Favorites Options').click()
  await page.getByRole('menuitemcheckbox', { name: 'This Gateway Only' }).click()
  await expect(card(page, 'Other goal')).toHaveCount(0)
  await expect(card(page, 'Other list')).toHaveCount(0)
  await expect(card(page, 'Here')).toBeVisible()
  await expect(card(page, 'My errands')).toBeVisible()
  await button(favorites(page), 'Show all cards').click()
  await button(card(page, 'Here'), 'Open Goals').click()
  await page.getByRole('button', { name: /Read twelve books/ }).click()
  await page.getByRole('button', { name: 'Remove from Favorites' }).click()
  await expect(page.getByRole('button', { name: 'Add to Favorites' })).toBeVisible()
  expect((await stored(page)).some((a) => a.goalId === 'g1')).toBe(false)
})
