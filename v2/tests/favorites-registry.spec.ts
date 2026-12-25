import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { localSource } from '../electron/connection'
import { actionNames, quickSizes, type QuickKind, type QuickAction } from '../src/shared/quickActions'
import { pluginName } from '../src/shared/checkins'
import { fakeInput } from './support/fake-input'
import { services } from './support/services'
import { escapeViewer, openViewer } from './support/viewer'
import { allowSyncedTiles, test, expect, jasper } from './support/fixture'
import {
  button,
  card,
  dialog,
  favorites,
  item,
  pinned,
  searchFavorites,
  seed,
  sent,
  stored,
} from './support/favorites'

test.use({ withAgent: true })
const kinds = Object.keys(actionNames) as QuickKind[]
const sizes = Object.keys(quickSizes) as (keyof typeof quickSizes)[]

test('QA16 syncs a v1 board with 34 other-account records, pages, sizes and an unknown kind without executing any', async ({
  hq: { page, server },
}) => {
  const key = 'hermes-hq-sync.favorites'
  const owner = server.profiles[0]
  const tiles = kinds.map((kind, i) => ({
    ...item(kind, 'Foreign ' + kind, {
      gatewayId: 'https://example.invalid|nous:24',
      size: sizes[i % sizes.length],
      bot: 'jasper',
      message: 'Wrong account',
      folderPath: '/Fictional',
    }),
    future: { badge: i },
  }))
  const unknown = {
    ...item('send', 'Next version'),
    kind: 'future-action',
    more: ['native'],
    message: 'Never send',
  }
  const heading = item('section', 'Studio')
  const pages = [
    { id: 'main', name: 'My studio' },
    { id: 'proof', name: 'Proofs', future: 'tab' },
  ]
  const data = { pages, tiles: [heading, ...tiles, unknown], layout: { version: 4 } }
  owner.ui_meta[key] = { v: 1, at: 10, by: 'Fixture', data }
  owner.ui_meta_revisions[key] = 3
  await jasper(page)
  await page.locator('#composer').fill('Unsent local text')
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings')!)
    localStorage.setItem('hq.settings', JSON.stringify({ ...p, synced: ['favorites'], quickPage: 'proof' }))
  })
  await page.reload()
  await expect.poll(async () => (await stored(page))?.length).toBe(data.tiles.length)
  await searchFavorites(page)
  const panel = favorites(page)
  await expect(panel.getByRole('article')).toHaveCount(data.tiles.length)
  await expect(panel.getByText(/Assigned to another gateway/)).toHaveCount(kinds.length)
  for (const tile of tiles) {
    const tileUI = card(page, tile.name)
    await expect(tileUI).toContainText('Assigned to another gateway')
    await expect(tileUI.locator('button:enabled')).toHaveCount(1)
    await expect(button(tileUI, 'Edit ' + tile.name)).toBeEnabled()
  }
  await expect(card(page, unknown.name)).toContainText('unavailable in this version')
  await button(card(page, 'Studio'), 'Studio').click()
  await expect(button(card(page, 'Studio'), 'Studio')).toHaveAttribute('aria-expanded', 'false')
  await button(favorites(page), 'Arrange').click()
  await button(panel, 'Move Foreign memo earlier').click()
  await button(panel, 'Done').click()
  await page.evaluate(() => window.dispatchEvent(new Event('hq.request.sync')))
  const writes = () =>
    server.calls.filter((c) => c.method === 'profiles.configure' && c.params.ui_meta?.[key])
  await expect.poll(() => writes().at(-1)?.params.ui_meta[key].data.tiles[1].id).toBe(tiles[1].id)
  const published = writes().at(-1)!.params.ui_meta[key].data
  expect(published.pages).toEqual(pages)
  expect(published.layout).toEqual(data.layout)
  expect(published.tiles).toEqual([
    { ...heading, collapsed: true },
    tiles[1],
    tiles[0],
    ...tiles.slice(2),
    unknown,
  ])
  expect(JSON.stringify(published)).not.toContain('Unsent local text')
  await page.reload()
  await searchFavorites(page)
  await expect(button(card(page, 'Studio'), 'Studio')).toHaveAttribute('aria-expanded', 'false')
  await button(card(page, 'Studio'), 'Studio').press('Enter')
  await expect(panel.getByRole('article').nth(1)).toHaveAccessibleName('Foreign memo')
  expect(sent(server)).toEqual([])
  expect(server.calls.some((c) => ['approval.respond', 'command.dispatch'].includes(c.method))).toBe(false)
})

test('QA16 all 34 kinds stay scoped during an offline restart and a reconnect with a deleted Bot', async ({
  hq: { page, server },
}) => {
  const tiles = kinds.map((kind, i) =>
    item(kind, 'Test ' + kind, {
      size: sizes[i % sizes.length],
      bot: 'atlas',
      flag: true,
      message: 'Do not send',
      sessionId: 'atlas-main',
      roomKey: 'deleted',
      project: 'deleted',
      url: 'file:///wrong',
      job: 'atlas|deleted',
      command: '/notes outline',
      folderPath: '/Studio',
      dashboardPageId: 'removed',
      taskView: 'list:deleted',
      goalId: 'removed',
      steps:
        kind === 'routine' ? [{ id: 'step', kind: 'send', bot: 'atlas', message: 'Do not send' }] : undefined,
    }),
  )
  await jasper(page)
  await seed(page, tiles)
  const panel = favorites(page)
  await expect(panel.getByRole('article')).toHaveCount(kinds.length)
  await expect
    .poll(() => page.evaluate(async () => (await window.hq.call('recentChats', undefined))?.selected))
    .toBe('jasper::')
  server.offline = true
  await page.reload()
  await expect(button(page, 'Offline · Reconnect')).toBeEnabled()
  await pinned(page)
  await expect(panel.getByRole('article')).toHaveCount(kinds.length)
  await expect(panel).toContainText('Offline · Reconnect')
  for (const tile of tiles) {
    const node = card(page, tile.name)
    await expect(button(node, 'Edit ' + tile.name)).toBeEnabled()
    if (
      [
        'send',
        'new-chat',
        'run-job',
        'memo',
        'talk',
        'prompt',
        'routine',
        'slash-command',
        'search',
        'add-task',
        'dashboard-page',
        'link',
      ].includes(tile.kind)
    )
      await expect(button(node, tile.name)).toBeDisabled()
    await expect(
      node.locator('.qa-job button:enabled,.qa-entry button:enabled,.prompt .primary:enabled'),
    ).toHaveCount(0)
  }
  await expect(card(page, 'Test gateway-status')).toContainText('Offline')
  await expect(card(page, 'Test limits')).toContainText('Offline')
  await button(card(page, 'Test active-runs'), 'Test active-runs').click()
  await expect(dialog(page, 'Test active-runs')).toContainText('Offline')
  await page.keyboard.press('Escape')
  server.profiles.splice(
    server.profiles.findIndex((p) => p.name === 'atlas'),
    1,
  )
  server.offline = false
  await page.locator('.offline-toast').click()
  await expect(page.locator('.offline-toast')).toHaveCount(0)
  if (!(await panel.isVisible())) await pinned(page)
  for (const kind of [
    'send',
    'new-chat',
    'prompt',
    'chat-session',
    'job-card',
    'live-peek',
    'open-chat',
    'memo',
    'talk',
    'add-task',
    'run-job',
    'quick-ask',
    'inline-ask',
    'files-folder',
    'tasks',
    'routine',
  ]) {
    await expect(card(page, 'Test ' + kind)).toContainText(/available Bot|available job/)
  }
  await expect(card(page, 'Test group-chat')).toContainText('Group unavailable')
  await expect(card(page, 'Test link')).toContainText('Edit this web address')
  expect(sent(server)).toEqual([])
  expect(server.calls.filter((c) => c.method === 'approval.respond')).toEqual([])
})

test('QA16 a read-only gateway keeps navigation and reporting available without allowing writes', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await seed(page, [
    item('send', 'Print', { message: 'Print proof' }),
    item('new-chat', 'Draft'),
    item('add-task', 'Assign'),
    item('inline-ask', 'Query', { message: 'Question' }),
    item('bot-card', 'Profile'),
    item('job-card', 'Schedule', { job: 'jasper|studio-0' }),
    item('gateway-status', 'Report'),
    item('routine', 'Repeat', {
      steps: [{ id: 'one', kind: 'send', bot: 'jasper', message: 'Print proof' }],
    }),
  ])
  expect(await page.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))).toBe(true)
  await page.reload()
  await pinned(page)
  for (const name of ['Print', 'Draft', 'Assign', 'Repeat']) {
    await expect(card(page, name)).toContainText('Read-only gateway')
    await expect(button(card(page, name), name)).toBeDisabled()
  }
  await expect(button(card(page, 'Query'), 'Ask Bot')).toBeDisabled()
  await expect(button(card(page, 'Profile'), 'New chat')).toHaveCount(0)
  await expect(card(page, 'Schedule')).toContainText('Morning briefing')
  await expect(button(card(page, 'Schedule'), 'Run now')).toHaveCount(0)
  await expect(button(card(page, 'Report'), 'Gateways')).toBeEnabled()
  await button(card(page, 'Profile'), 'Open chat').click()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  expect(sent(server)).toEqual([])
  expect(server.calls.filter((c) => c.method === 'approval.respond')).toEqual([])
})

test('QA16 a stopped routine keeps completed progress across navigation and continues without duplicate sends or jobs', async ({
  hq: { page, server },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes scheduler')
  test.setTimeout(120000)
  await jasper(page)
  const name = 'Bind sample proof'
  const id = await page.evaluate(
    async (name) =>
      (
        await window.hq.call('jobDetails', {
          profile: 'jasper',
          action: 'create',
          fields: {
            name,
            schedule: '0 8 * * 1',
            prompt: 'Check fictional proofs',
            deliver: 'inbox',
            model: 'studio',
            provider: 'fixture',
          },
        })
      ).id!,
    name,
  )
  server.jobs.get('jasper')!.push({ job_id: id, name, state: 'scheduled', enabled: true })
  const job = { bot: 'jasper', job: 'jasper|' + id, jobName: name }
  const steps = [
    { id: 'one', kind: 'send', bot: 'jasper', message: 'First proof' },
    { id: 'two', kind: 'run-job', ...job },
    { id: 'three', kind: 'send', bot: 'atlas', message: 'Final proof' },
  ]
  await seed(page, [
    item('routine', 'Proof run', { steps }),
    item('run-job', 'Manual job', job),
    item('routine', 'Open Jasper', { steps: [{ id: 'open', kind: 'open-chat', bot: 'jasper' }] }),
  ])
  const tile = card(page, 'Proof run')
  const launch = button(tile, 'Proof run')
  const response = server.answer.bind(server)
  let release: (() => void) | undefined
  let delay = true
  server.answer = (profile, method, params) => {
    if (delay && profile === 'jasper' && method === 'cron.manage' && params.action === 'list') {
      delay = false
      return new Promise((resolve) => {
        release = () => resolve(response(profile, method, params))
      })
    }
    return response(profile, method, params)
  }
  await launch.click()
  await button(dialog(page, 'Review Proof run'), 'Run routine').click()
  await expect(tile).toContainText('Submitted to @jasper')
  await expect.poll(() => !!release).toBe(true)
  await button(tile, 'Stop routine').click()
  release!()
  await expect(tile).toContainText('Stopped at step 2')
  expect(sent(server)).toEqual([['jasper', 'First proof']])
  await button(card(page, 'Open Jasper'), 'Open Jasper').click()
  await button(dialog(page, 'Review Open Jasper'), 'Run routine').click()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await pinned(page)
  await expect(tile).toContainText('Stopped at step 2')
  await button(tile, 'Edit Proof run').click()
  const editor = dialog(page, 'Edit Routine')
  await editor.getByRole('group', { name: 'Step 3' }).getByLabel('Message').fill('Revised proof')
  await button(editor, 'Save action').click()
  await launch.click()
  const review = dialog(page, 'Review Proof run')
  await expect(review).toContainText('Already completed')
  await button(review, 'Continue routine').evaluate((el: HTMLButtonElement) => {
    el.click()
    el.click()
  })
  await expect(tile).toContainText('Routine completed', { timeout: 60000 })
  await expect(tile).toContainText('2 · Run Job · Run queued')
  expect(sent(server)).toEqual([
    ['jasper', 'First proof'],
    ['atlas', 'Revised proof'],
  ])
  const manual = card(page, 'Manual job')
  await button(manual, 'Manual job').click()
  await button(dialog(page, 'Review Manual job'), 'Run job').click()
  await expect(manual).toContainText('already been requested', { timeout: 60000 })
  server.jobs.set('jasper', [])
  await button(manual, 'Manual job').click()
  await button(dialog(page, 'Review Manual job'), 'Run job').click()
  await expect(manual).toContainText('changed or is unavailable')
  expect(sent(server)).toHaveLength(2)
})

test('QA16 approvals and Needs You fence changed digests and competing taps against the same live request', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await seed(page, [item('approvals', 'Decisions'), item('needs-you', 'Attention', { bot: 'jasper' })])
  const first = card(page, 'Decisions')
  const second = card(page, 'Attention')
  const sid = 'jasper-main'
  const q = {
    prompt_id: 'proof',
    description: 'Read proof notes?',
    command: 'Read proof.md',
    choices: ['once', 'deny'],
  }
  server.send('jasper', sid, 'approval.request', q)
  await expect(first).toContainText(q.command)
  await expect(second).toContainText(q.command)
  const answers = () => server.calls.filter((c) => c.method === 'approval.respond')
  server.pendingQuestions.get(sid)!.command = 'Read updated.md'
  await button(first, 'Allow once').click()
  await expect(first).toContainText('Read updated.md')
  expect(answers()).toEqual([])
  await expect(button(first, 'Allow once')).toBeEnabled()
  await expect(button(second, 'Allow once')).toBeEnabled()
  await favorites(page).evaluate((el) => {
    const buttons = Array.from(el.querySelectorAll('button')).filter((b) => b.textContent === 'Allow once')
    if (buttons.length !== 2) throw Error('Expected the same approval in two cards')
    buttons.forEach((b) => b.click())
  })
  await expect.poll(answers).toHaveLength(1)
  await expect(first).toContainText('No Approvals Waiting')
  await expect(second).toContainText('No pending requests')
  expect(answers()).toMatchObject([
    { profile: 'jasper', params: { session_id: sid, prompt_id: 'proof', choice: 'once' } },
  ])
  expect(sent(server)).toEqual([])
})

test('QA16 the approvals card answers every request, questions too, also in a chat not opened yet', async ({
  hq: { page, server },
}) => {
  server.liveSessions.add('atlas-main')
  server.pendingQuestions.set('atlas-main', {
    kind: 'approval',
    prompt_id: 'away',
    description: 'Move notes?',
    command: 'mv notes',
    choices: ['once', 'deny'],
    execution_generation: 1,
  })
  await jasper(page)
  await seed(page, [item('approvals', 'Decisions')])
  const decisions = card(page, 'Decisions')
  await expect(decisions).toContainText('1 waiting')
  // Its words are read in the background. Nothing is selected or answered.
  await expect(decisions).toContainText('mv notes')
  await expect(decisions).not.toContainText('Status unconfirmed. Open chat to review.')
  await expect(favorites(page)).toBeVisible()
  server.send('jasper', 'jasper-main', 'clarify.request', {
    prompt_id: 'color',
    reason: 'The proof needs a cover.',
    question: 'Which color should the cover be?',
    choices: ['Blue', 'Green'],
  })
  await expect(decisions).toContainText('2 waiting')
  await decisions.getByText('Green', { exact: true }).click()
  const submit = button(decisions, 'Submit')
  if (await submit.isVisible()) await submit.click()
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'clarify.respond'))
    .toMatchObject([
      { profile: 'jasper', params: { session_id: 'jasper-main', prompt_id: 'color', answer: 'Green' } },
    ])
  await expect(decisions).toContainText('1 waiting')
  await decisions.getByRole('button', { name: /^Open Atlas/ }).click()
  await expect(
    page.getByRole('group', { name: 'Hermes request' }).getByText('mv notes').first(),
  ).toBeVisible()
  expect(server.calls.filter((c) => c.method === 'approval.respond')).toEqual([])
})

test('QA16 a chat not opened yet, and a second request in one chat, are answered from the card', async ({
  hq: { page, server },
}) => {
  const approval = (id: string, command: string) => ({
    prompt_id: id,
    description: command,
    command,
    choices: ['once', 'deny'],
  })
  server.liveSessions.add('atlas-main')
  server.pendingQuestions.set('atlas-main', { kind: 'approval', execution_generation: 1, ...approval('away', 'mv notes') })
  await jasper(page)
  await seed(page, [item('approvals', 'Decisions')])
  const decisions = card(page, 'Decisions')
  const away = decisions.getByRole('region', { name: 'Atlas' })
  await expect(away).toContainText('mv notes')
  server.send('jasper', 'jasper-main', 'approval.request', approval('first', 'cp proof'))
  server.send('jasper', 'jasper-main', 'approval.request', approval('second', 'cp cover'))
  await expect(decisions).toContainText('3 waiting')
  const second = decisions.getByRole('region', { name: 'Jasper' }).filter({ hasText: 'cp cover' })
  await expect(second.getByRole('button', { name: /^Next request/ })).toHaveCount(0)
  await button(second, 'Deny').click()
  const answers = () =>
    server.calls
      .filter((c) => c.method === 'approval.respond')
      .map((c) => [c.profile, c.params.session_id, c.params.prompt_id, c.params.choice])
  await expect.poll(answers).toEqual([['jasper', 'jasper-main', 'second', 'deny']])
  await button(away, 'Allow once').click()
  await expect.poll(answers).toEqual([
    ['jasper', 'jasper-main', 'second', 'deny'],
    ['atlas', 'atlas-main', 'away', 'once'],
  ])
  await expect(away).toHaveCount(0)
  await expect(favorites(page)).toBeVisible()
})

test('QA16 Needs You lists failed and overdue jobs of every Bot and names a Bot it could not check', async ({
  hq: { page, server },
}) => {
  const job = (job_id: string, name: string, extra = {}) => ({
    job_id,
    name,
    schedule: '0 8 * * *',
    state: 'scheduled',
    enabled: true,
    last_status: 'ok',
    ...extra,
  })
  server.jobs.set('atlas', [
    job('late', 'Water the plants', { next_run_at: new Date(Date.now() - 3_600_000).toISOString() }),
    job('fine', 'Tidy notes'),
  ])
  const brief = job('brief', 'Morning briefing', { last_status: 'error' })
  server.jobs.set('jasper', [brief])
  await jasper(page)
  await seed(page, [item('needs-you', 'Attention', { size: 'large' })])
  const attention = card(page, 'Attention')
  await expect(attention).toContainText('Water the plants')
  await expect(attention).toContainText('Atlas · Overdue')
  await expect(attention).toContainText('Jasper · Last run failed')
  await expect(attention).not.toContainText('Tidy notes')
  const late = attention.locator('.qa-job', { hasText: 'Water the plants' })
  await button(late, 'Retry job').click()
  await expect(button(late, 'Confirm run')).toBeVisible()
  await button(late, 'Cancel').click()
  server.jobs.set('atlas', [])
  brief.last_status = 'ok'
  await button(favorites(page), 'Refresh cards').click()
  await expect(attention).toContainText('No failed or overdue jobs.')
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (profile === 'atlas' && method === 'cron.manage') throw Error('Scheduler unavailable')
    return answer(profile, method, params)
  }
  await button(favorites(page), 'Refresh cards').click()
  await expect(attention).toContainText('Could not load jobs for Atlas.')
  await expect(attention).not.toContainText('No failed or overdue jobs.')
  server.answer = answer
  server.jobs.set('atlas', [job('late', 'Water the plants', { state: 'error' })])
  await button(favorites(page), 'Refresh cards').click()
  await button(attention, 'Water the plants').click()
  await expect(page.locator('.jobs-workspace')).toContainText('Water the plants')
})

test('QA16 a right-click or Shift+F10 opens, resizes, duplicates, moves and removes one card', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await seed(page, [
    item('send', 'Daily note', { message: 'Hello' }),
    item('usage', 'Spend'),
    item('section', 'Studio'),
    item('tasks', 'List'),
  ])
  const menu = page.getByRole('menu')
  const choose = (name: string, role: 'menuitem' | 'menuitemradio' = 'menuitem') =>
    menu.getByRole(role, { name, exact: true }).click()
  await card(page, 'Daily note').click({ button: 'right' })
  await expect(menu.getByRole('menuitemradio', { name: 'Small' })).toHaveAttribute('aria-checked', 'true')
  await expect(menu.getByRole('menuitem', { name: 'Open' })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('card-menu.png') })
  await choose('Wide', 'menuitemradio')
  await expect(card(page, 'Daily note')).toHaveAttribute('data-size', 'wide')
  await card(page, 'Daily note').click({ button: 'right' })
  await choose('Short', 'menuitemradio')
  await expect(card(page, 'Daily note')).toHaveAttribute('data-short', 'true')
  await button(card(page, 'Daily note'), 'Daily note').press('Shift+F10')
  await choose('Duplicate')
  await expect(card(page, 'Daily note Copy')).toBeVisible()
  expect((await stored(page)).map((t) => t.name)).toEqual([
    'Daily note',
    'Daily note Copy',
    'Spend',
    'Studio',
    'List',
  ])
  await card(page, 'Daily note Copy').click({ button: 'right' })
  await choose('Move to Page')
  await choose('Home', 'menuitemradio')
  await expect(card(page, 'Daily note Copy')).toHaveCount(0)
  expect((await stored(page))[1].pageId).toBeUndefined()
  await card(page, 'Studio').click({ button: 'right' })
  await choose('Collapse Section')
  await expect(card(page, 'List')).toHaveCount(0)
  await card(page, 'Studio').click({ button: 'right' })
  await choose('Expand Section')
  await card(page, 'Daily note').click({ button: 'right' })
  await choose('Edit…')
  await dialog(page, 'Edit Send Message').getByRole('button', { name: 'Cancel' }).click()
  await card(page, 'Daily note').click({ button: 'right' })
  await choose('Remove')
  await expect(card(page, 'Daily note')).toHaveCount(0)
  await button(favorites(page), 'Undo').click()
  await expect(card(page, 'Daily note')).toBeVisible()
  await card(page, 'Spend').click({ button: 'right' })
  await expect(menu.getByRole('menuitemradio', { name: 'Vertical' })).toBeVisible()
  await page.keyboard.press('Escape')
  await card(page, 'List').locator('h3').click({ button: 'right' })
  await choose('Open')
  await expect(page.getByRole('main', { name: 'Tasks' })).toBeVisible()
  await pinned(page)
  await seed(page, [item('gateway-status', 'Report')], {}, false)
  await card(page, 'Report').locator('h3').click({ button: 'right' })
  await choose('Open')
  await expect(page.getByRole('button', { name: 'Review Restart gateway', exact: true })).toBeVisible()
  expect(sent(server)).toEqual([])
})

test('QA16 command, reviewed web link, destination aliases and missing targets use the chosen Bot once', async ({
  hq: { app, page, server },
}) => {
  type Links = typeof globalThis & { links: string[] }
  await app.evaluate(({ shell }) => {
    const state = globalThis as Links
    state.links = []
    shell.openExternal = async (url) => {
      state.links.push(url)
    }
  })
  const links = () => app.evaluate(() => (globalThis as Links).links)
  await jasper(page)
  await seed(page, [
    item('slash-command', 'Use notes', { bot: 'atlas', command: '/notes proof' }),
    item('slash-command', 'Missing command', { command: '/missing draft' }),
    item('slash-command', 'Unsafe command', { command: '/notes\n/other' }),
    item('link', 'Sample link', { url: 'https://example.invalid/sample' }),
    item('link', 'Invalid link', { url: 'file:///sample' }),
    item('page', 'Schedules', { page: 'jobs' }),
    item('page', 'Old Files', { page: 'artifacts' }),
    item('page', 'Deleted page', { page: 'gone' }),
  ])
  const launch = (name: string) => button(card(page, name), name)
  await expect(launch('Invalid link')).toBeDisabled()
  await expect(launch('Unsafe command')).toBeDisabled()
  await expect(launch('Deleted page')).toBeDisabled()
  await launch('Sample link').click()
  const link = dialog(page, 'Review Sample link')
  await expect(link).toContainText('https://example.invalid/sample')
  await button(link, 'Cancel').click()
  expect(await links()).toEqual([])
  await launch('Sample link').click()
  await button(link, 'Open link').click()
  await expect.poll(links).toEqual(['https://example.invalid/sample'])
  await launch('Missing command').click()
  await button(dialog(page, 'Review Missing command'), 'Continue').click()
  await expect(card(page, 'Missing command')).toContainText(
    /Could not send|unconfirmed|unavailable|isn’t available/,
  )
  expect(sent(server)).toEqual([])
  await launch('Use notes').click()
  await expect(dialog(page, 'Review Use notes')).toContainText('Atlas · @atlas')
  await button(dialog(page, 'Review Use notes'), 'Continue').click()
  await expect(card(page, 'Use notes')).toContainText('Submitted to @atlas')
  expect(sent(server)).toEqual([['atlas', '/notes proof']])
  expect(server.calls.filter((c) => c.method === 'command.dispatch')).toMatchObject([
    { profile: 'atlas', params: { session_id: 'atlas-main', name: 'notes', arg: 'proof' } },
  ])
  await launch('Schedules').click()
  await expect(page.locator('.jobs-workspace')).toBeVisible()
  await pinned(page)
  await launch('Old Files').click()
  await expect(page.locator('.workspace-files')).toBeVisible()
  expect(await links()).toHaveLength(1)
})

test('QA16 voice memo, Talk, Bot Status and dictated Quick Ask use only the chosen Bot and preserve drafts', async ({
  hq: { page, server },
}) => {
  const calls = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'on linen' } : 404,
  )
  await jasper(page)
  await page.locator('#composer').fill('Leave my Jasper draft untouched')
  await seed(
    page,
    [
      item('memo', 'Voice note', { bot: 'atlas' }),
      item('talk', 'Speak', { bot: 'atlas' }),
      item('bot-card', 'Artist', { bot: 'atlas', flag: true, message: 'Ignored data' }),
      item('quick-ask', 'Question', { bot: 'jasper', message: 'Print', flag: false }),
    ],
    { gatewayTranscription: true },
  )
  await fakeInput(page)
  await button(card(page, 'Voice note'), 'Voice note').click()
  const memo = dialog(page, 'Voice memo')
  await expect(button(memo, 'Record voice memo')).toBeFocused()
  await button(memo, 'Cancel').click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await pinned(page)
  await button(card(page, 'Speak'), 'Speak').click()
  // A conversation opens above the message field, in the Bot's own chat.
  const talk = page.locator('.composer-container').getByRole('group', { name: 'Voice chat', exact: true })
  await expect(talk).toContainText('Atlas · Listening')
  await expect(page.locator('html')).toHaveAttribute('data-live', '1')
  await button(talk, 'End call').click()
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  await pinned(page)
  const artist = card(page, 'Artist')
  await expect(artist).toContainText('Atlas')
  await button(artist, 'New chat').click()
  await expect(page.locator('#composer')).toHaveValue('')
  await expect(page.locator('.chat-title')).toContainText('New chat')
  expect(sent(server)).toHaveLength(0)
  await pinned(page)
  await button(artist, 'Open chat').click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await pinned(page)
  await button(card(page, 'Question'), 'Question').click()
  const ask = dialog(page, 'Quick Ask')
  const input = ask.getByRole('textbox', { name: 'Question for Jasper' })
  // Wait for an actual audio chunk. A live track can precede the first
  // recorded sample, particularly on a fast Mac.
  await page.evaluate(() => {
    const start = MediaRecorder.prototype.start
    MediaRecorder.prototype.start = function (timeslice?: number) {
      this.addEventListener('dataavailable', (e) => {
        if (e.data.size) document.documentElement.dataset.chunk = 'ready'
      })
      start.call(this, timeslice)
    }
  })
  await button(ask, 'Dictate question').click()
  await expect(page.locator('html')).toHaveAttribute('data-live', '1')
  await expect(page.locator('html')).toHaveAttribute('data-chunk', 'ready')
  await button(ask, 'Finish dictation').click()
  await expect(input).toHaveValue('Print on linen')
  expect(calls.filter((c) => c.path === '/api/audio/transcribe').map((c) => c.profile)).toEqual(['jasper'])
  server.failNext = true
  await button(ask, 'Ask Bot').click()
  await expect(ask.getByRole('alert')).toBeVisible()
  await expect(input).toHaveValue('Print on linen')
  await button(ask, 'Ask Bot').click()
  await expect(ask.locator('.qa-answer').getByRole('status')).toContainText('Received Print on linen')
  await expect(input).toHaveValue('')
  await expect(ask).toBeVisible()
  await button(ask, 'Open chat').click()
  await expect(page.locator('#composer')).toHaveValue('Leave my Jasper draft untouched')
  expect(sent(server)).toEqual([
    ['jasper', 'Print on linen'],
    ['jasper', 'Print on linen'],
  ])
})

test('QA16 live job cards refresh missing or renamed jobs, and a group opens only its original room', async ({
  hq: { page, server },
}) => {
  const room_id = 'fixture-book'
  const members = [
    { profile: 'default', member_id: 'a', handle: 'hermes', display_name: 'HQ' },
    { profile: 'jasper', member_id: 'b', handle: 'jasper', display_name: 'Jasper' },
  ]
  server.rooms.push({
    room_id,
    name: 'Book club',
    members,
    revision: 2,
    latest_seq: 0,
    updated_at: Date.now() / 1000,
  })
  server.roomLogs.set(room_id, [])
  server.roomDrivers.set(room_id, {
    routing_modes: ['everyone'],
    pending_actions: [],
    working: false,
    blocked: false,
  })
  await jasper(page)
  const job = item('job-card', 'Briefing', { job: 'jasper|studio-0', jobName: 'Morning briefing' })
  await seed(page, [
    job,
    item('group-chat', 'Open club', { roomKey: room_id }),
    item('group-chat', 'Missing club', { roomKey: 'gone' }),
  ])
  const group = card(page, 'Open club')
  await expect(group).toContainText('Book club')
  await expect(group).toContainText('2 members')
  await expect(card(page, 'Missing club')).toContainText('Group unavailable')
  const status = card(page, 'Briefing')
  await expect(status).toContainText('Morning briefing')
  await button(status, 'Run now').click()
  server.jobs.get('jasper')![0].name = 'Changed name'
  await button(status, 'Confirm run').click()
  await expect(status).toContainText('changed or is unavailable')
  server.jobs.set('jasper', [])
  await button(favorites(page), 'Refresh cards').click()
  await expect(status).toContainText('Job unavailable')
  await expect(button(status, 'Run now')).toHaveCount(0)
  await button(group, 'Open chat').click()
  await expect(page.locator('.chat-title')).toContainText('Book club')
  await jasper(page)
  await pinned(page)
  server.rooms.length = 0
  await button(group, 'Open chat').click()
  await expect(group).toContainText('Group unavailable')
  server.send('default', '', 'groups.changed', { room_ids: [room_id] })
  await expect(button(group, 'Open chat')).toHaveCount(0)
  expect(sent(server)).toEqual([])
})

test('QA16 dashboard tile and page respect preview approval, page identity and deleted targets', async ({
  hq: { app, page, server, dir },
}) => {
  const file = join(dir, 'Proofs.html')
  await writeFile(
    file,
    '<strong>Fictional cover</strong><button onclick="this.textContent=\'Ready\'">Check</button>' +
      '<script>document.querySelector("strong").textContent="Interactive cover"</script>',
  )
  await allowSyncedTiles(app, [file])
  const pin = {
    profile: 'jasper',
    title: 'Print progress',
    size: 'small',
    value: file,
    id: 'jasper\u001f' + file,
    label: 'Proofs.html',
    kind: 'file',
    pinnedAt: 1,
    sessionId: 'jasper-main',
    sessionTitle: 'Bot Chat',
    version: 2,
    page: 'studio',
  }
  const pages = [
    { id: 'main', name: 'Main' },
    { id: 'studio', name: 'Studio' },
  ]
  const key = 'hermes-hq-sync.pins'
  server.profiles[0].ui_meta[key] = { v: 1, at: 42, by: 'Fixture', data: { pins: [pin], pages } }
  await jasper(page)
  await seed(page, [
    item('dashboard-tile', 'Print', { pin: pin.id, size: 'wide' }),
    item('dashboard-page', 'Studio page', { dashboardPageId: 'studio' }),
    item('dashboard-page', 'Removed page', { dashboardPageId: 'deleted' }),
    item('dashboard-tile', 'Removed tile', { pin: 'missing' }),
  ])
  const tile = card(page, 'Print')
  const tiles = page.locator('.tiles-workspace')
  await expect(tile).toContainText('Print progress')
  await expect(tile.locator('iframe')).toHaveCount(0)
  await expect(card(page, 'Removed tile')).toContainText('Tile unavailable')
  await button(card(page, 'Removed page'), 'Removed page').click()
  await expect(card(page, 'Removed page')).toContainText('page has been removed')
  await button(card(page, 'Studio page'), 'Studio page').click()
  await expect(button(tiles, 'Studio')).toHaveAttribute('aria-pressed', 'true')
  await pinned(page)
  await button(tile, 'Review preview in Tiles').click()
  await expect(button(tiles, 'Studio')).toHaveAttribute('aria-pressed', 'true')
  await button(tiles, 'Show previews').click()
  await expect(tiles.frameLocator('iframe').locator('strong')).toHaveText('Fictional cover')
  await pinned(page)
  await expect(tile.frameLocator('iframe').locator('strong')).toHaveText('Fictional cover')
  await expect(tile.frameLocator('iframe').locator('script')).toHaveCount(0)
  await tile.locator('button.qa-tile').click()
  await expect(tiles).toBeVisible()
  const opened = page.locator('.tile-preview').frameLocator('iframe')
  await expect(opened.locator('strong')).toHaveText('Interactive cover')
  await button(page, 'Expand').click()
  await opened.getByRole('button', { name: 'Check' }).focus()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Expand')).toBeVisible()
  await opened.getByRole('button', { name: 'Check' }).click()
  await expect(opened.getByRole('button', { name: 'Ready' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'Print progress')).toHaveCount(0)
  await pinned(page)
  const setHidden = async (hidden: string[]) => {
    await page.evaluate((hiddenArtifacts) => {
      const p = JSON.parse(localStorage.getItem('hq.settings')!)
      localStorage.setItem('hq.settings', JSON.stringify({ ...p, hiddenArtifacts }))
    }, hidden)
    await page.reload()
    await pinned(page)
  }
  await setHidden([JSON.stringify([pin.profile, pin.value])])
  await expect(tile).toContainText('Tile unavailable')
  await expect(tile.locator('iframe')).toHaveCount(0)
  await expect(tile).not.toContainText('Print progress')
  await setHidden([])
  await expect(tile).toContainText('Print progress')
  server.profiles[0].ui_meta[key] = {
    v: 1,
    at: 43,
    by: 'Fixture',
    data: { pins: [], pages: pages.slice(0, 1) },
  }
  await button(favorites(page), 'Refresh cards').click()
  await expect(tile).toContainText('Tile unavailable')
  expect(sent(server)).toEqual([])
})

test('QA16 Kanban is filtered to the requested board and Usage reports the selected period, including missing data', async ({
  hq: { page, server },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes Kanban helper')
  test.slow()
  await jasper(page)
  await page.evaluate(async () => {
    const profile = 'jasper'
    const board = 'binding'
    const { instance } = await window.hq.call('agentBoard', {
      profile,
      newBoard: { slug: board, name: 'Binding' },
    })
    await window.hq.call('agentBoard', {
      profile,
      board,
      create: {
        instance,
        id: crypto.randomUUID(),
        title: 'Compare stitching',
        body: 'Proof the binding',
        lane: 'blocked',
      },
    })
  })
  await seed(page, [
    item('kanban', 'Book work', { boardSlug: 'binding', columnStatus: 'blocked' }),
    item('kanban', 'Other stage', { boardSlug: 'binding', columnStatus: 'done' }),
    item('kanban', 'Gone board', { boardSlug: 'missing' }),
    item('usage', 'Print usage', { days: 30 }),
    item('usage', 'Native usage', { bot: undefined, days: 7 }),
    item('kanban', 'Native board', { bot: undefined }),
  ])
  const kanban = card(page, 'Book work')
  await expect(kanban).toContainText('Compare stitching', { timeout: 45000 })
  await expect(kanban).toContainText('blocked 1')
  await expect(card(page, 'Other stage')).toContainText('0 cards', { timeout: 45000 })
  await expect(card(page, 'Gone board')).toContainText('Board unavailable', { timeout: 45000 })
  await expect(card(page, 'Print usage')).toContainText('30 days', { timeout: 45000 })
  await expect(card(page, 'Print usage')).toContainText('0 tokens')
  await expect(card(page, 'Native usage')).toContainText('7 days')
  await expect(button(card(page, 'Native board'), 'Open Kanban')).toBeEnabled({ timeout: 45000 })
  await button(kanban, 'Open Kanban').click()
  await expect(page.getByRole('combobox', { name: 'Kanban board' })).toHaveValue('binding', {
    timeout: 45000,
  })
  await expect(page.getByRole('region', { name: 'Kanban columns' })).toContainText('Compare stitching')
  await pinned(page)
  await button(card(page, 'Print usage'), 'Open Usage').click({ timeout: 45000 })
  await expect(dialog(page, 'Settings')).toContainText('Usage')
  expect(sent(server)).toEqual([])
})

test('QA16 Inline Ask receives the exact run, live tool activity follows its owner and check-ins stay on the selected profile', async ({
  hq: { app, page, server },
}) => {
  await app.evaluate(({ app }) => {
    const installed = new WeakSet<Electron.Session>()
    app.on('web-contents-created', (_, contents) => {
      if (installed.has(contents.session)) return
      installed.add(contents.session)
      contents.session.protocol.handle('https', () => new Response('Fictional browser'))
    })
  })
  const base = '/api/plugins/' + pluginName
  const calls = services(server, (q) => {
    if (!q.path.startsWith(base)) return 404
    if (q.path === base + '/overview')
      return {
        status: {
          version: '0.8.0-beta.3',
          timezone: 'America/Chicago',
          settings: { enabled: true },
          counts: { open_loops: 1 },
          budgets: { messages_used_today: 2 },
        },
        loops: [{ id: 'proof', title: 'Review print notes' }],
      }
    if (q.path === base + '/checkin' && q.method === 'POST') return { ok: true }
    return 404
  })
  await jasper(page)
  const tiles: QuickAction[] = [
    item('inline-ask', 'Ask here', { bot: 'atlas' }),
    item('live-peek', 'Live work', { bot: 'atlas' }),
    item('proactivity', 'Studio check-ins', { bot: 'jasper' }),
    item('live-peek', 'Live overview', { bot: undefined }),
    item('proactivity', 'Default check-ins', { bot: undefined }),
  ]
  await seed(page, tiles)
  const ask = card(page, 'Ask here')
  const peek = card(page, 'Live work')
  const checkins = card(page, 'Studio check-ins')
  await expect(checkins).toContainText('1 open')
  await expect(card(page, 'Default check-ins')).toContainText('@default · 1 open')
  await expect(checkins).toContainText('2 nudges today')
  await button(checkins, 'Check in now').click()
  await expect
    .poll(() => calls.filter((c) => c.path === base + '/checkin').map((c) => c.profile))
    .toEqual(['jasper'])
  await expect(peek).toContainText('No live browser')
  await ask.getByRole('textbox').fill('hold the page')
  await button(ask, 'Ask Bot').click()
  await expect(ask.getByRole('status')).toContainText('Received')
  server.send('atlas', 'atlas-main', 'tool.start', { tool_id: 'look', name: 'browser_snapshot', args: {} })
  await expect(peek).toContainText('Browser · @atlas')
  await expect(card(page, 'Live overview')).toContainText('Browser · @atlas')
  const viewer = await openViewer(app, page, 'watchBrowser', () => button(peek, 'Watch').click())
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(page.getByRole('complementary', { name: 'Browser', exact: true })).toHaveCount(0)
  await escapeViewer(viewer)
  server.send('atlas', 'atlas-main', 'tool.complete', {
    tool_id: 'look',
    name: 'browser_snapshot',
    result_text: 'Done',
  })
  server.complete('atlas', 'Proof reviewed')
  await pinned(page)
  await expect(peek).toContainText('No live browser')
  await expect(ask.getByRole('status')).toContainText('Proof reviewed')
  await button(ask, 'Clear result').click()
  await expect(ask.getByRole('status')).toHaveCount(0)
  expect(sent(server)).toEqual([['atlas', 'hold the page']])
})
