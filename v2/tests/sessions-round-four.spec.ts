import type { Page } from '@playwright/test'
import { test, expect, jasper, type Fixture } from './support/fixture'
import { services } from './support/services'

type Data = Record<string, any>
const site = '/Users/me/site',
  ledger = '/Users/me/ledger',
  press = '/Users/me/press'
const now = Math.floor(Date.now() / 1000)
const chats: [string, string, string?][] = [
  ['jasper-poster', 'Poster notes', site + '/docs'],
  ['jasper-flyer', 'Flyer copy', site],
  ['jasper-loose', 'Weekend list'],
  ['atlas-tree', 'Print proofs', site],
  ['atlas-budget', 'Budget review', ledger],
]
const project = (id: string, name: string, path: string): Data => ({
  id,
  slug: id,
  name,
  created_at: 100,
  primary_path: path,
  folders: [{ path }],
})

function seed(server: Fixture, pulls?: Record<string, Data>) {
  const calls: { profile: string; method: string; params: Data }[] = []
  const folders = new Map(chats.map(([id, , cwd]) => [id, cwd]))
  const state = { linked: '', reads: 0 }
  chats.forEach(([id, title]) => {
    server.threads.set(id, [{ row_id: 5, role: 'assistant', text: title + ' are ready.' }])
    server.titles.set(id, title)
  })
  server.projectLists.set('jasper', [project('site', 'Site', site)] as never)
  server.projectLists.set('atlas', [
    project('site-a', 'Site', site),
    project('ledger', 'Ledger', ledger),
  ] as never)
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params: Data) => {
    if (
      /^projects\.(create|update|delete)$/.test(method) ||
      method === 'session.mutate' ||
      method === 'session.create'
    )
      calls.push({ profile, method, params })
    const list = server.projectLists.get(profile) as Data[] | undefined
    if (method === 'projects.tree')
      return {
        projects: [
          { id: 'site', label: 'Site', path: site },
          { id: 'auto:press', label: 'press', path: press, isAuto: true },
          { id: 'auto:desk', label: 'desk', path: '/Users/me/desk', isAuto: true },
        ],
      }
    if (method === 'projects.project_sessions') return { project: null }
    if (method === 'projects.update')
      return {
        project: Object.assign(
          list!.find((item) => item.id === params.id)!,
          params,
        ),
      }
    if (method === 'projects.create') {
      const made = project('made', params.name, params.folders[0])
      server.projectLists.set(profile, [...(list ?? []), made] as never)
      return { project: made }
    }
    if (method === 'session.mutate' && params.operation === 'workspace') {
      folders.set(params.session_id, params.payload.cwd)
      return { status: 'ok', session_id: params.session_id, revision: 2, cwd: params.payload.cwd }
    }
    if (method === 'session.create' && params.cwd) {
      const made = answer(profile, method, params) as Data
      return { ...made, info: { ...made.info, cwd: params.cwd } }
    }
    const result = answer(profile, method, params) as Data
    if (method === 'session.list')
      for (const item of result.sessions) {
        const at = chats.findIndex(([id]) => id === item.id)
        if (at >= 0) Object.assign(item, { last_active_at: now - at * 60, cwd: folders.get(item.id) })
      }
    return result
  }
  const http = services(server, ({ profile, path, method, body }) => {
    if (path === '/api/config') return { terminal: { cwd: profile === 'atlas' ? '~/desk' : '.' } }
    if (path === '/api/files/mkdir') return { path: '/Users/me/Projects/garden' }
    if (!pulls) return 404
    if (path.endsWith('/pr-repos')) {
      if (method === 'PUT') {
        state.linked = String(body.path)
        return { repo: { ...body, main: 'main' } }
      }
      return { repos: state.linked ? [{ project: site, path: state.linked, main: 'main' }] : [] }
    }
    if (path.endsWith('/pr-mark')) return { ok: true, closed: body.closed }
    if (path.endsWith('/pr-status')) {
      state.reads++
      return {
        sessions: (body.sessions as Data[]).flatMap(({ id }) =>
          pulls[id] ? [{ profile, id, ...pulls[id] }] : [],
        ),
      }
    }
    return 404
  })
  return { calls, http, state }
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
  await expect(row('Budget review')).toBeVisible()
  const choose = async (
    menu: string,
    option: string,
    role: 'menuitemcheckbox' | 'menuitemradio' | 'menuitem' = 'menuitemradio',
  ) => {
    await list.getByRole('button', { name: /Sort and group chats/ }).click()
    await page.getByRole('menuitem', { name: menu, exact: true }).press('ArrowRight')
    await page.getByRole(role, { name: option, exact: true }).press('Enter')
    if (await page.getByRole('menu').first().isVisible()) await page.keyboard.press('Escape')
  }
  const titles = () =>
    list.locator('.session-conversation .session-subject').filter({ visible: true }).allTextContents()
  const act = async (chat: string, label: string) => {
    await row(chat).click({ button: 'right' })
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  }
  return { list, row, choose, titles, act }
}
const saved = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings') || '{}').sessionPrefs)
const shot = (page: Page, name: string) =>
  page.screenshot({ path: 'test-results/round4-' + name + '.png', scale: 'css' })

test('a drag puts chats in your own order, and onto a project asks before moving', async ({
  hq: { page, server },
}) => {
  test.setTimeout(90000)
  const { calls } = seed(server)
  const { list, row, choose, titles, act } = await open(page)
  const before = await titles()
  expect(before.slice(0, 5)).toEqual([
    'Poster notes',
    'Flyer copy',
    'Weekend list',
    'Print proofs',
    'Budget review',
  ])
  await row('Budget review').dragTo(row('Flyer copy'))
  await expect
    .poll(async () => (await titles()).slice(0, 5))
    .toEqual(['Poster notes', 'Budget review', 'Flyer copy', 'Weekend list', 'Print proofs'])
  expect((await saved(page)).sortBy).toBe('manual')
  // The menu moves one step inside the same order.
  await row('Weekend list').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move up', exact: true }).click()
  await expect.poll(async () => (await titles())[2]).toBe('Weekend list')
  // An order chosen by hand still puts pinned chats first.
  await act('Print proofs', 'Pin chat')
  const headings = () => list.locator('.section-title > span').filter({ visible: true }).allTextContents()
  await expect.poll(headings).toEqual(['Pinned', 'Recent'])
  expect((await titles())[0]).toBe('Print proofs')
  await choose('Group by', 'Project')
  const group = (key: string) =>
    list.locator('.section').filter({ has: page.locator(`[data-project-group="${key}"]`) })
  await expect(group(site).locator('.session-conversation')).toHaveCount(3)
  await row('Weekend list').dragTo(group('/Users/me/ledger').locator('[data-project-group]'))
  const dialog = page.getByRole('dialog', { name: 'Move to Ledger?' })
  await expect(dialog.locator('dd')).toHaveText(['Home', ledger])
  await shot(page, 'drop-on-project')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  expect(calls.filter((call) => call.params.operation !== 'sidebar')).toEqual([])
  await row('Weekend list').dragTo(group('/Users/me/ledger').locator('[data-project-group]'))
  await dialog.getByRole('button', { name: 'Move chat' }).click()
  await expect(page.getByText('Moved to Ledger')).toBeVisible()
  expect(
    calls.filter((call) => call.params.operation !== 'sidebar').map((call) => [call.profile, call.method]),
  ).toEqual([
    ['jasper', 'projects.create'],
    ['jasper', 'session.mutate'],
  ])
})

test('the open chat can be archived or deleted with its draft, and Undo brings both back', async ({
  hq: { page, server },
}) => {
  test.setTimeout(90000)
  seed(server)
  const { row, act } = await open(page)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  const composer = page.locator('#composer')
  await row('Weekend list').click()
  await expect(page.locator('.chat .bubble')).toHaveText('Weekend list are ready.')
  await composer.fill('Bring the map')
  await act('Weekend list', 'Archive chat')
  await expect(page.locator('.session-undo')).toContainText('Archived “Weekend list”')
  await expect(page.locator('.session-undo')).toContainText('Find it in Archived.')
  await shot(page, 'archive-undo')
  await expect(row('Weekend list')).toHaveCount(0)
  await expect(composer).not.toHaveValue('Bring the map')
  expect(server.archivedSessions.has('jasper-loose')).toBe(true)
  await undo.click()
  await expect.poll(() => server.archivedSessions.has('jasper-loose')).toBe(false)
  await row('Weekend list').click()
  await expect(composer).toHaveValue('Bring the map')
  await act('Weekend list', 'Delete chat')
  await expect(row('Weekend list')).toHaveCount(0)
  await expect(composer).not.toHaveValue('Bring the map')
  await undo.click()
  await row('Weekend list').click()
  await expect(composer).toHaveValue('Bring the map')
  await act('Weekend list', 'Delete chat')
  await expect.poll(() => server.threads.has('jasper-loose'), { timeout: 12000 }).toBe(false)
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.includes('jasper-loose') && key.startsWith('hq.draft')),
    ),
  ).toEqual([])
})

test('a branch opens at once, and an archived chat keeps every action', async ({ hq: { page, server } }) => {
  const { calls } = seed(server)
  const { list, row, act } = await open(page)
  await act('Flyer copy', 'Archive chat')
  await expect.poll(() => server.archivedSessions.has('jasper-flyer')).toBe(true)
  await act('Weekend list', 'Branch in new chat')
  await expect(page.locator('.chat-title')).toContainText('Branch · Weekend list')
  await list.getByLabel('Filter all chats').selectOption('archived')
  await row('Flyer copy').click({ button: 'right' })
  const items = await page.getByRole('menuitem').allTextContents()
  for (const label of [
    'Open chat',
    'Pin chat',
    'Mark as unread',
    'Rename chat',
    'Branch in new chat',
    'Share or export chat…',
    'Move to project…',
    'Restore chat',
    'Delete chat',
  ])
    expect(items).toContain(label)
  expect(items).not.toContain('Archive chat')
  await shot(page, 'archived-menu')
  await page.getByRole('menuitem', { name: 'Rename chat' }).click()
  await page.getByRole('dialog').getByLabel('Chat title').fill('Flyer copy, final')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(row('Flyer copy, final')).toBeVisible()
  expect(server.archivedSessions.has('jasper-flyer')).toBe(true)
  await act('Flyer copy, final', 'Pin chat')
  await expect.poll(() => server.pinnedSessions.has('jasper-flyer')).toBe(true)
  await act('Flyer copy, final', 'Delete chat')
  await expect.poll(() => server.threads.has('jasper-flyer'), { timeout: 12000 }).toBe(false)
  expect(
    calls.filter((call) => call.params.session_id === 'jasper-flyer').map((call) => call.params.operation),
  ).toEqual(['archive', 'rename', 'sidebar', 'delete'])
})

test('a new chat starts in the project of a chat or of the filter, and keeps it when the Bot changes', async ({
  hq: { page, server },
}) => {
  test.setTimeout(90000)
  const { calls } = seed(server)
  const { list, row, choose, act } = await open(page)
  const picker = page.getByRole('button', { name: /^Choose project/ })
  await act('Poster notes', 'New chat in Site')
  await expect(picker).toContainText('Site')
  await page.locator('[data-session-bot]').click()
  await page.getByRole('menuitemradio', { name: /Atlas/ }).click()
  await expect(page.locator('[data-session-bot]')).toContainText('Atlas')
  await expect(picker).toContainText('Site')
  await choose('Project filter', 'Ledger', 'menuitemcheckbox')
  await expect(row(/./)).toHaveCount(1)
  await list.getByRole('button', { name: 'New chat', exact: true }).click()
  await expect(picker).toContainText('Ledger')
  await choose('Project filter', 'Ledger', 'menuitemcheckbox')
  // Folders Hermes found are offered apart from projects, without a Bot's own working folder.
  await row('Weekend list').click()
  await list.getByRole('button', { name: 'New chat', exact: true }).click()
  await expect(picker).toBeVisible()
  await picker.click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'In a Folder' })).toBeDisabled()
  await expect(menu.getByRole('menuitemradio', { name: /press/ })).toBeVisible()
  await expect(menu.getByRole('menuitemradio', { name: /desk/ })).toHaveCount(0)
  await shot(page, 'project-menu')
  await menu.getByRole('menuitemradio', { name: /press/ }).click()
  await expect(picker).toContainText('press')
  await picker.click()
  await expect(menu.getByRole('menuitemradio', { name: /press/ })).toContainText('Last Used')
  await menu.getByRole('menuitem', { name: /All projects and folders/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose a project' })
  await dialog.getByRole('searchbox').fill('ledger')
  await expect(dialog.locator('.row')).toHaveCount(1)
  await expect(dialog).toContainText('With Atlas')
  await shot(page, 'project-search')
  await dialog.getByRole('searchbox').fill('press')
  await dialog.getByRole('searchbox').press('Enter')
  await page.locator('#composer').fill('Check the plates')
  await page.locator('#composer').press('Enter')
  await expect
    .poll(() => calls.filter((call) => call.method === 'session.create').at(-1)?.params)
    .toMatchObject({ cwd: press, cwd_explicit: true })
  expect(calls.filter((call) => call.method === 'session.create').at(-1)!.params).not.toHaveProperty(
    'project_id',
  )
})

test('a project page switches projects, narrows to one Bot, and Home gathers the rest', async ({
  hq: { page, server },
}) => {
  seed(server)
  const { list, row } = await open(page)
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await expect(list.locator('[data-project="home"]')).toContainText('Home')
  await expect(list.locator('[data-project="home"] .command-star')).toHaveCount(0)
  await list.getByRole('button', { name: /^Site/ }).click()
  await expect(row('Print proofs')).toBeVisible()
  await list.getByRole('button', { name: 'Filter chats by Bot, All Bots' }).click()
  await page.getByRole('menuitemradio', { name: 'Atlas' }).click()
  await expect(row(/./)).toHaveCount(1)
  await shot(page, 'project-bot')
  await list.getByRole('button', { name: 'Filter chats by Bot, Atlas only' }).click()
  await page.getByRole('menuitemradio', { name: 'All Bots' }).click()
  await expect(row(/./)).toHaveCount(3)
  await row('Print proofs').hover()
  await list.getByRole('button', { name: 'Mark done: Print proofs' }).click()
  await expect(page.locator('.session-undo')).toContainText('Done “Print proofs”')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => server.archivedSessions.has('atlas-tree')).toBe(false)
  await list.getByRole('button', { name: 'Switch project, Site' }).click()
  await page.getByRole('menuitemradio', { name: 'Home' }).click()
  await expect(row('Weekend list')).toBeVisible()
  await expect(row('Poster notes')).toHaveCount(0)
  await shot(page, 'home')
  await list.getByRole('button', { name: 'Project actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Home settings…' }).click()
  const settings = page.getByRole('dialog', { name: 'Home settings' })
  await settings.getByRole('switch', { name: 'Pins stay in project' }).click()
  await settings.getByRole('button', { name: 'Icon Guide' }).click()
  await expect(page.getByRole('dialog', { name: 'Icon Guide' })).toContainText(
    'The chat is waiting for your input.',
  )
  await shot(page, 'home-guide')
  expect((await saved(page)).projectPinsLocal).toEqual({ home: true })
  // Home is no project, so nothing is remembered as one.
  expect(
    await page.evaluate(() =>
      Object.values(JSON.parse(localStorage.getItem('hq.settings') || '{}').projectMembership ?? {}),
    ),
  ).not.toContain('home')
})

test('a review refreshes in place, links a repository for an unmatched chat and opens the commits', async ({
  hq: { page, server, app },
}) => {
  const { state } = seed(server, {
    'jasper-poster': {
      state: 'open',
      number: 12,
      branch: 'poster',
      url: 'https://github.com/example/site/pull/12',
      checks: { state: 'running', passed: 0, failed: 0, running: 2 },
    },
    'jasper-flyer': { state: 'unknown' },
  })
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => {
      ;(globalThis as never as { opened: string[] }).opened = [url]
    }
  })
  const { list, row } = await open(page)
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await list.getByRole('button', { name: /^Site/ }).click()
  await row('Poster notes').hover()
  await list.getByRole('button', { name: 'Branch and pull requests: Poster notes' }).click()
  const dialog = page.getByRole('dialog', { name: 'Branch and pull requests' })
  await expect(dialog.getByRole('button', { name: 'View commits' })).toBeVisible()
  const reads = state.reads
  await dialog.getByRole('button', { name: 'Refresh pull request' }).click()
  await expect.poll(() => state.reads).toBe(reads + 1)
  await expect(dialog.getByRole('button', { name: 'View commits' })).toBeVisible()
  await shot(page, 'review')
  await dialog.getByRole('button', { name: 'View commits' }).click()
  await expect
    .poll(() => app.evaluate(() => (globalThis as never as { opened?: string[] }).opened))
    .toEqual(['https://github.com/example/site/pull/12/commits'])
  await page.keyboard.press('Escape')
  await row('Flyer copy').hover()
  await list.getByRole('button', { name: 'Branch and pull requests: Flyer copy' }).click()
  await expect(dialog).toContainText('No linked repository matched this chat’s branch.')
  await dialog.getByRole('button', { name: 'Link repository…' }).click()
  const link = page.getByRole('dialog', { name: 'Linked repository' })
  await link.getByRole('button', { name: 'Link repository' }).click()
  await expect.poll(() => state.linked).toBe(site)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
})

test('a new project takes its icon and color with it, and a rename reaches every Bot', async ({
  hq: { page, server },
}) => {
  const { calls } = seed(server)
  const { list } = await open(page)
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await list.getByRole('button', { name: /^Site/ }).click()
  await list.getByRole('button', { name: 'Project actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Project settings…' }).click()
  await page.getByRole('button', { name: 'Appearance and new chat defaults' }).click()
  const reasoning = page.getByLabel('Project reasoning')
  expect(await reasoning.locator('option').allTextContents()).toEqual([
    'Bot default',
    'Off',
    'Minimal',
    'Low',
    'Medium',
    'High',
    'Extra high',
    'Max',
    'Ultra',
  ])
  await reasoning.selectOption('ultra')
  expect((await saved(page)).projectNewChat[site].reasoning).toBe('ultra')
  await page.getByRole('button', { name: 'Edit project' }).click()
  await page.getByRole('textbox', { name: 'Project name' }).fill('Launch')
  await page.getByRole('button', { name: 'Save project' }).click()
  await expect
    .poll(() =>
      calls
        .filter((call) => call.method === 'projects.update')
        .map((call) => [call.profile, call.params.id, call.params.name]),
    )
    .toEqual([
      ['atlas', 'site-a', 'Launch'],
      ['jasper', 'site', 'Launch'],
    ])
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByRole('textbox', { name: 'Project name' }).fill('Garden')
  await page.getByRole('button', { name: 'Icon and color…' }).click()
  const picker = page.getByRole('dialog', { name: 'Project icon' })
  await picker.getByLabel('Project color').selectOption('4')
  await picker.getByRole('group', { name: 'Project icons' }).getByRole('button').first().click()
  await shot(page, 'new-look')
  await picker.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Create project' }).click()
  const garden = '/Users/me/Projects/garden'
  await expect.poll(async () => (await saved(page)).projectLooks?.[garden]).toMatchObject({ color: 4 })
  expect((await saved(page)).projectLooks[garden].symbol).toBeTruthy()
  expect(Object.keys((await saved(page)).projectLooks)).toEqual([garden])
})
