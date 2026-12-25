import type { Page } from '@playwright/test'
import { test, expect, jasper, type Fixture } from './support/fixture'

type Data = Record<string, any>
const chats: [string, string, string?][] = [
  ['jasper-poster', 'Poster notes', '/Users/me/site/docs'],
  ['jasper-loose', 'Weekend list'],
  ['atlas-tree', 'Print proofs', '/Users/me/trees/site-two'],
  ['atlas-budget', 'Budget review', '/Users/me/ledger'],
]
const project = (id: string, name: string, path: string, folders: string[] = []): Data => ({
  id,
  slug: id,
  name,
  created_at: 100,
  primary_path: path,
  folders: [path, ...folders].map((value) => ({ path: value })),
})

function seed(server: Fixture) {
  const calls: { profile: string; method: string; params: Data }[] = []
  const waiting = new Set<string>()
  const folders = new Map(chats.map(([id, , cwd]) => [id, cwd]))
  for (const [id, title] of chats) {
    server.threads.set(id, [{ row_id: 5, role: 'assistant', text: title + ' are ready.' }])
    server.titles.set(id, title)
  }
  server.projectLists.set('jasper', [project('site', 'Site', '/Users/me/site', ['/Users/me/trees/site-two'])])
  server.projectLists.set('atlas', [
    project('site-a', 'Website', '/Users/me/site/'),
    project('ledger', 'Ledger', '/Users/me/ledger'),
  ])
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params: Data) => {
    if (/^projects\.(create|update|delete)$/.test(method) || method === 'session.mutate')
      calls.push({ profile, method, params })
    const list = server.projectLists.get(profile) as Data[] | undefined
    if (method === 'session.active_list')
      return { sessions: [...waiting].map((id) => ({ session_key: id, status: 'waiting' })) }
    if (method === 'projects.tree')
      return { projects: profile === 'jasper' ? [{ id: 'site', sessionIds: ['jasper-old'] }] : [] }
    if (method === 'projects.project_sessions') return { project: null }
    if (method === 'projects.update')
      return {
        project: Object.assign(
          list!.find((item) => item.id === params.id)!,
          params,
        ),
      }
    if (method === 'projects.delete') {
      server.projectLists.set(profile, list!.filter((item) => item.id !== params.id) as never)
      return { ok: true }
    }
    if (method === 'projects.create') {
      const made = project('made-' + profile, params.name, params.folders[0])
      server.projectLists.set(profile, [...(list ?? []), made] as never)
      return { project: made }
    }
    if (method === 'session.mutate' && params.operation === 'workspace') {
      folders.set(params.session_id, params.payload.cwd)
      return { status: 'ok', session_id: params.session_id, revision: 2, cwd: params.payload.cwd }
    }
    const result = answer(profile, method, params) as Data
    for (const item of method === 'session.list' ? result.sessions : [])
      if (folders.get(item.id)) item.cwd = folders.get(item.id)
    return result
  }
  return { calls, waiting }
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
  const groups = list.locator('[data-project-group]')
  return { list, row, choose, groups }
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: 'test-results/parity-' + name + '.png', scale: 'css' })

test('Sessions narrows to one Bot, and a narrowed search can widen without losing it', async ({
  hq: { page, server },
}) => {
  seed(server)
  const { list, row } = await open(page)
  const bots = list.getByLabel('Filter chats by Bot')
  await bots.selectOption({ label: 'Atlas' })
  await expect(row('Poster notes')).toHaveCount(0)
  await expect(row('Budget review')).toBeVisible()
  const search = list.getByRole('searchbox', { name: 'Search Atlas' })
  await search.fill('Poster')
  await expect(list).toContainText('No results for “Poster”')
  await list.getByRole('group', { name: 'Search in' }).getByRole('button', { name: 'All chats' }).click()
  await expect(row('Poster notes')).toBeVisible()
  await shot(page, 'widen')
  await search.fill('')
  await expect(row('Poster notes')).toHaveCount(0)
  await expect(bots.locator('option:checked')).toHaveText('Atlas')
})

test('grouping and filtering use saved projects, merge checkouts and offer project actions', async ({
  hq: { page, server },
}) => {
  const { calls } = seed(server)
  const { list, row, choose, groups } = await open(page)
  await choose('Group by', 'Project')
  await expect(groups).toHaveText([/Site|Ledger/, /Site|Ledger/, /Home/])
  const site = list.locator('.section').filter({ has: page.locator('[data-project-group="/Users/me/site"]') })
  await expect(site.locator('.session-conversation')).toHaveCount(2)
  await expect(site).toContainText('Poster notes')
  await expect(site).toContainText('Print proofs')
  await expect(site.locator('.project-group')).toContainText('Updated')
  await shot(page, 'groups')
  await site.getByRole('button', { name: 'Project actions: Site' }).click()
  await shot(page, 'project-menu')
  await page.getByRole('menuitem', { name: 'Rename project…' }).click()
  await page.getByRole('dialog').getByLabel('Project name').fill('Launch')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(groups.filter({ hasText: 'Launch' })).toHaveCount(1)
  expect(calls.filter((c) => c.method === 'projects.update').map((c) => [c.profile, c.params])).toEqual(
    expect.arrayContaining([
      ['jasper', { id: 'site', name: 'Launch' }],
      ['atlas', { id: 'site-a', name: 'Launch' }],
    ]),
  )
  await choose('Project filter', 'Launch', 'menuitemcheckbox')
  await expect(row(/./)).toHaveCount(2)
  await choose('Project filter', 'Ledger', 'menuitemcheckbox')
  await expect(row(/./)).toHaveCount(3)
  await expect(list.getByRole('button', { name: 'Sort and group chats, 2 filters' })).toBeVisible()
  await list.getByRole('button', { name: /Sort and group chats/ }).click()
  await page.getByRole('menuitem', { name: 'Project filter' }).press('ArrowRight')
  await shot(page, 'project-filter')
  await expect(page.getByRole('menuitem', { name: 'New project…' })).toBeVisible()
  await page.keyboard.press('Escape')
  if (await page.getByRole('menu').first().isVisible()) await page.keyboard.press('Escape')
  await list.getByRole('button', { name: /Sort and group chats/ }).click()
  await page.getByRole('menuitem', { name: 'Clear filters' }).click()
  await list.getByRole('button', { name: 'Project actions: Ledger' }).click()
  await page.getByRole('menuitem', { name: 'Remove saved project…' }).click()
  await expect(page.getByRole('dialog')).toContainText('/Users/me/ledger')
  await shot(page, 'remove-project')
  await page.getByRole('dialog').getByRole('button', { name: 'Remove saved project' }).click()
  await expect(groups.filter({ hasText: 'Ledger' })).toHaveCount(0)
  await expect(row('Budget review')).toBeVisible()
})

test('a project page searches its own chats, archived ones included, or every chat', async ({
  hq: { page, server },
}) => {
  seed(server)
  server.threads.set('jasper-old', [{ row_id: 5, role: 'assistant', text: 'Kept.' }])
  server.titles.set('jasper-old', 'Poster archive')
  const { list, row } = await open(page)
  await row('Poster archive').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Archive chat' }).click()
  await expect(row('Poster archive')).toHaveCount(0)
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await list.getByRole('button', { name: /^Site/ }).click()
  await expect(row('Print proofs')).toBeVisible()
  const search = list.getByRole('searchbox', { name: 'Search this project' })
  await search.fill('poster')
  await expect(row(/./)).toHaveCount(2)
  await expect(row('Poster archive')).toContainText('Archived')
  await expect(row('Poster notes')).toBeVisible()
  await shot(page, 'project-search')
  await search.fill('Budget')
  await expect(list).toContainText('No matching chats in this project.')
  await list.getByRole('group', { name: 'Search in' }).getByRole('button', { name: 'All chats' }).click()
  await expect(row('Budget review')).toBeVisible()
  await shot(page, 'project-wide')
  await search.fill('')
  await expect(row('Print proofs')).toBeVisible()
  await expect(row('Budget review')).toHaveCount(0)
})

test('an archived chat opens for reading and takes a message only after Restore', async ({
  hq: { page, server },
}) => {
  const { calls } = seed(server)
  const { list, row } = await open(page)
  await row('Weekend list').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Archive chat' }).click()
  await expect(row('Weekend list')).toHaveCount(0)
  calls.length = 0
  await list.getByLabel('Filter all chats').selectOption('archived')
  await row('Weekend list').click()
  await expect(page.locator('.chat .bubble')).toHaveText('Weekend list are ready.')
  const note = page.getByText('This chat is archived. Restore it to send a message.')
  await expect(note).toBeVisible()
  await page.locator('#composer').fill('One more thing')
  await page.locator('#composer').press('Enter')
  await expect(page.locator('#composer')).toHaveValue('One more thing')
  await shot(page, 'archived')
  expect(server.archivedSessions.has('jasper-loose')).toBe(true)
  expect(calls).toEqual([])
  await row('Weekend list').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Open chat' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Restore chat' }).click()
  await expect(note).toHaveCount(0)
  expect(server.archivedSessions.has('jasper-loose')).toBe(false)
  await expect(page.locator('#composer')).toHaveValue('One more thing')
})

test('Mark all as read covers every Bot, and Try again repeats only what failed', async ({
  hq: { page, server },
}) => {
  const { calls } = seed(server)
  for (const id of ['jasper-poster', 'atlas-tree', 'atlas-budget']) server.unreadSessions.add(id)
  const { list } = await open(page)
  await expect(list.locator('[data-unread]')).toHaveCount(3)
  let refuse = true
  const answer = server.answer
  server.answer = (profile, method, params: Data) => {
    if (refuse && method === 'session.mutate' && params.session_id === 'atlas-budget') throw Error('Busy')
    return answer(profile, method, params)
  }
  await list.getByRole('button', { name: /Sort and group chats/ }).click()
  await page.getByRole('menuitem', { name: 'Mark all as read' }).click()
  const alert = list.getByRole('alert').filter({ hasText: 'Couldn’t mark every chat as read. @atlas' })
  await expect(alert).toBeVisible()
  await shot(page, 'mark-all')
  expect([...server.unreadSessions]).toEqual(['atlas-budget'])
  refuse = false
  calls.length = 0
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toHaveCount(0)
  await expect(list.locator('[data-unread]')).toHaveCount(0)
  expect(server.unreadSessions.size).toBe(0)
  expect(calls.map((c) => c.params.session_id)).toEqual(['atlas-budget'])
})

test('a waiting chat this Mac never opened says Needs you in every grouping', async ({
  hq: { page, server },
}) => {
  const { waiting } = seed(server)
  waiting.add('atlas-budget')
  const { list, row, choose } = await open(page)
  await expect(list.locator('.section').filter({ hasText: 'Needs you' })).toContainText('Budget review', {
    timeout: 15_000,
  })
  await choose('Group by', 'Bot')
  await expect(row('Budget review')).toContainText('Needs you')
  await expect(row('Print proofs')).not.toContainText('Needs you')
  await choose('Group by', 'Project')
  await expect(row('Budget review')).toContainText('Needs you')
  await expect(list.locator('[data-project-group="/Users/me/ledger"]')).toContainText('Waiting for you')
  await shot(page, 'needs-you')
})

test('moving a chat names both folders, adds another Bot’s project and can make a new one', async ({
  hq: { page, server },
}) => {
  const { calls } = seed(server)
  const { row } = await open(page)
  const dialog = page.getByRole('dialog')
  await row('Poster notes').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to project…' }).click()
  await expect(dialog).toContainText('From other Bots')
  await expect(dialog.getByRole('button', { name: /^Site/ })).toHaveCount(0)
  await shot(page, 'move-list')
  await dialog.getByRole('button', { name: /Ledger/ }).click()
  await expect(dialog.locator('dd')).toHaveText(['/Users/me/site/docs', '/Users/me/ledger'])
  await expect(dialog).toContainText('This also adds the project for Jasper.')
  expect(calls).toEqual([])
  await shot(page, 'move-confirm')
  await dialog.getByRole('button', { name: 'Move chat' }).click()
  await expect(page.getByText('Moved to Ledger')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(calls.map((c) => [c.profile, c.method, c.params.folders ?? c.params.payload.cwd])).toEqual([
    ['jasper', 'projects.create', ['/Users/me/ledger']],
    ['jasper', 'session.mutate', '/Users/me/ledger'],
  ])
  await row('Poster notes').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to project…' }).click()
  await dialog.getByRole('button', { name: 'New project…' }).click()
  await dialog.getByLabel('Project name').fill('Posters')
  await shot(page, 'move-new')
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await expect(dialog.locator('dd')).toHaveText(['/Users/me/ledger', 'A new folder in Projects'])
  await dialog.getByRole('button', { name: 'Back' }).click()
  await dialog
    .getByRole('button', { name: 'Cancel' })
    .or(dialog.getByRole('button', { name: 'Close' }))
    .first()
    .click()
})

const actions = async (page: Page) => page.getByRole('menuitem').allTextContents()
test('the Projects tab shows what waits, counts chats, orders by hand and shares one menu', async ({
  hq: { page, server },
}) => {
  test.setTimeout(90000)
  const { waiting, calls } = seed(server)
  waiting.add('atlas-budget')
  const { list } = await open(page)
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  const rows = list.locator('.project-directory [data-project]')
  const keys = () => rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-project')))
  const site = rows.and(page.locator('[data-project="/Users/me/site"]')),
    ledger = rows.and(page.locator('[data-project="/Users/me/ledger"]'))
  await expect(ledger).toContainText('Waiting for you')
  await expect(ledger.locator('.project-count')).toHaveText('1')
  await expect(site).toContainText('Updated')
  await expect(site.locator('.project-count')).toHaveText('2')
  expect(await keys()).toEqual(['/Users/me/ledger', '/Users/me/site', 'home'])
  await shot(page, 'projects-tab')
  waiting.clear()
  await expect(ledger).not.toContainText('Waiting for you', { timeout: 40000 })
  await list.getByRole('button', { name: 'Reorder projects…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Reorder projects' })
  const order = () =>
    dialog
      .locator('[data-order]')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-order')))
  expect((await order()).at(-1)).toBe('home')
  await expect(dialog.getByRole('button', { name: 'Use default order' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Move up: Home' }).click()
  await expect.poll(async () => (await order())[1]).toBe('home')
  const before = await order()
  await dialog.locator('[data-order]').nth(2).dragTo(dialog.locator('[data-order]').nth(0))
  await expect.poll(order).toEqual([before[2], before[0], before[1]])
  await shot(page, 'reorder-projects')
  await dialog.getByRole('button', { name: 'Favorite Ledger' }).click()
  await expect(dialog.getByRole('button', { name: 'Unfavorite Ledger' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Unfavorite Ledger' }).click()
  await dialog.getByRole('button', { name: 'Use default order' }).click()
  await expect.poll(async () => (await order()).at(-1)).toBe('home')
  await page.keyboard.press('Escape')
  await site.locator('.row').click({ button: 'right' })
  expect(await actions(page)).toEqual([
    'New chat',
    'New chat with…',
    'Favorite',
    'Move up',
    'Move down',
    'Reorder projects…',
    'Icon and color…',
    'Project settings…',
    'Rename project…',
    'Archive project',
    'Remove saved project…',
  ])
  await shot(page, 'project-row-menu')
  await page.getByRole('menuitem', { name: 'Archive project' }).click()
  await expect(site).toHaveCount(0)
  await list.getByRole('searchbox', { name: 'Search projects' }).fill('site')
  await expect(site).toContainText('Archived')
  await site.locator('.row').press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'New chat', exact: true })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Unarchive project' }).click()
  await list.getByRole('searchbox', { name: 'Search projects' }).fill('')
  await expect(site).toBeVisible()
  await expect(site).not.toContainText('Archived')
  await site.locator('.row').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename project…' }).click()
  await page.getByRole('dialog').getByLabel('Project name').fill('Launch')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(site).toContainText('Launch')
  expect(calls.filter((call) => call.method === 'projects.update')).toHaveLength(2)

  // Removed on another device while this name was being typed: the new name makes it again on the same folder.
  await site.locator('.row').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename project…' }).click()
  const answer = server.answer
  server.answer = (profile, method, params: Data) => {
    if (method === 'projects.update' && profile === 'atlas') {
      server.projectLists.set(
        profile,
        (server.projectLists.get(profile) as Data[]).filter((item) => item.id !== params.id) as never,
      )
      throw Object.assign(Error('no such project'), { code: 5062 })
    }
    return answer(profile, method, params)
  }
  await page.getByRole('dialog').getByLabel('Project name').fill('Launch day')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(site).toContainText('Launch day')
  await expect(page.getByRole('dialog', { name: 'Rename project' })).toHaveCount(0)
  expect(
    calls.filter((call) => call.method === 'projects.create').map((call) => [call.profile, call.params]),
  ).toEqual([
    [
      'atlas',
      expect.objectContaining({
        name: 'Launch day',
        folders: [expect.stringMatching(/^\/.*site$/)],
        use: false,
      }),
    ],
  ])
})

test('removing a shared project can be tried again after one Bot refused', async ({
  hq: { page, server },
}) => {
  const { calls } = seed(server)
  const { list, choose, groups } = await open(page)
  await choose('Group by', 'Project')
  const answer = server.answer
  let refuse = true
  server.answer = (profile, method, params: Data) => {
    if (
      method === 'projects.delete' &&
      !(server.projectLists.get(profile) as Data[]).some((item) => item.id === params.id)
    )
      throw Object.assign(Error('no such project'), { code: 5062 })
    if (refuse && method === 'projects.delete' && profile === 'atlas') {
      refuse = false
      throw Error('The gateway is busy.')
    }
    return answer(profile, method, params)
  }
  await list.getByRole('button', { name: 'Project actions: Site' }).click()
  await page.getByRole('menuitem', { name: 'Remove saved project…' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Remove saved project' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Couldn’t remove saved project. The gateway is busy.')
  await dialog.getByRole('button', { name: 'Remove saved project' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(groups).toHaveText([/Ledger/, /Home/])
  expect(calls.filter((call) => call.method === 'projects.delete').map((call) => call.profile)).toEqual([
    'jasper',
    'atlas',
  ])
})

test('an archived project takes its chats off the list until it returns', async ({
  hq: { page, server },
}) => {
  seed(server)
  const { list, row, choose, groups } = await open(page)
  await choose('Group by', 'Project')
  await list.getByRole('button', { name: 'Project actions: Ledger' }).click()
  await page.getByRole('menuitem', { name: 'Archive project' }).click()
  await expect(groups).toHaveText([/Site/, /Home/])
  await expect(row('Budget review')).toHaveCount(0)
  await list.getByRole('searchbox', { name: 'Search all chats' }).fill('Budget')
  await expect(row('Budget review')).toBeVisible()
})

test('a new project chat can start with a Bot that lacks the project', async ({ hq: { page, server } }) => {
  const { calls } = seed(server)
  const { list } = await open(page)
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await list.getByRole('button', { name: /^Ledger/ }).click()
  await list.getByRole('button', { name: 'Project actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New chat with…' }).click()
  const dialog = page.getByRole('dialog', { name: 'New chat' })
  await expect(dialog.locator('.section').first()).toContainText('Atlas')
  await expect(dialog.locator('.section').last()).toContainText('Other Bots')
  await shot(page, 'new-chat-with')
  // The first try fails and says why. The next one goes through.
  const answer = server.answer.bind(server)
  let failing = true
  server.answer = (profile, method, params) => {
    if (method === 'projects.create' && failing) {
      failing = false
      throw Error('The gateway is busy.')
    }
    return answer(profile, method, params)
  }
  await dialog.getByRole('button', { name: /^Jasper/ }).click()
  await expect(dialog.getByRole('alert')).toContainText('The gateway is busy.')
  await dialog.getByRole('button', { name: 'Make default: Jasper' }).click()
  await dialog.getByRole('button', { name: /^Jasper/ }).click()
  await expect(dialog).toHaveCount(0)
  expect(
    calls
      .filter((call) => call.method === 'projects.create')
      .map((call) => [call.profile, call.params.name, call.params.folders]),
  ).toEqual([['jasper', 'Ledger', ['/Users/me/ledger']]])
  await expect(page.locator('#composer')).toBeVisible()
  await expect(page.locator('main, body').first()).toContainText('Ledger')
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('hq.settings') || '{}').sessionPrefs.projectBots,
    ),
  ).toEqual({ '/Users/me/ledger': 'jasper' })
})
