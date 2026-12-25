import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AxeBuilder } from '@axe-core/playwright'
import type { DownloadItem } from 'electron'
import type { WebSocket } from 'ws'
import { localSource } from '../electron/connection'
import type { AgentOps } from '../src/shared/agent'
import { expect, hermesResponse, jasper, test, type Session } from './support/fixture'

test.skip(!localSource(), 'Requires the installed Hermes Kanban helper')
test.use({ withAgent: true })
test.slow()
const afterHermes = expect.configure(hermesResponse)

async function checkPanel({ page }: Session) {
  await expect
    .poll(() => page.locator('.work-scroll').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0)
  const results = await new AxeBuilder({ page })
    .include('.work-scroll')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(
    results.violations
      .filter((v) => ['serious', 'critical'].includes(v.impact || ''))
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([])
}

async function kanban({ page, server }: Session) {
  await jasper(page)
  const panel = page.locator('.work-scroll')
  const button = (name: string | RegExp) =>
    panel.getByRole('button', { name, exact: typeof name === 'string' })
  const choice = (name: string) => panel.getByRole('combobox', { name, exact: true })
  const rail = (name: string) =>
    page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true })
  const board = (query: AgentOps['agentBoard'][0]) =>
    page.evaluate(async (q) => {
      if (q.create && !q.create.instance) {
        const { instance } = await window.hq.call('agentBoard', { profile: q.profile, board: q.board })
        q.create.instance = instance
      }
      return window.hq.call('agentBoard', q)
    }, query)
  const task = (query: AgentOps['agentTask'][0]) =>
    page.evaluate((q) => window.hq.call('agentTask', q), query)
  const sockets = new Map<string, WebSocket>()
  server.gateway.on('connection', (socket, request) => {
    const url = new URL(request.url!, 'http://localhost')
    if (url.pathname !== '/api/plugins/kanban/events') return
    if (request.headers['x-hermes-gateway-ticket'] !== 'fixture-default' || url.searchParams.has('ticket')) return socket.terminate()
    sockets.set(url.searchParams.get('board')!, socket)
  })
  const watching = (board: string) => sockets.get(board)?.readyState === 1
  const notify = async (board: string) => {
    await expect.poll(() => watching(board)).toBe(true)
    sockets.get(board)!.send(JSON.stringify({ events: [{ kind: 'changed' }] }))
  }
  return { panel, button, choice, rail, board, task, notify, watching, sockets }
}

test('Shared boards keep the chat and reject outdated changes from another profile', async ({ hq }) => {
  const { page, resize } = hq
  const { panel, button, choice, rail, board, notify } = await kanban(hq)
  const draft = page.locator('#composer')
  await draft.fill('Review print samples tomorrow')
  await resize(1440, 900)
  await rail('More').press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Kanban', exact: true })
    .press('Enter')
  await afterHermes(choice('Kanban board')).toHaveValue('default')
  await button('Manage boards').click()
  await expect(button('Delete board')).toHaveCount(0)
  await expect(button('Archive board')).toHaveCount(0)
  await button('Cancel').click()
  await button('New board').click()
  await panel.getByLabel('Board name').fill('Print studio')
  await button('Create board').click()
  const select = choice('Kanban board')
  await afterHermes(select).toHaveValue('print-studio')
  const other = { profile: 'atlas', board: 'print-studio' }
  const original = await board(other)
  await button('Manage boards').click()
  await panel.getByLabel('Find a board').fill('no such board')
  await expect(panel.getByRole('status')).toHaveText('No matching boards.')
  await panel.getByLabel('Find a board').fill('print')
  await expect(button(/Default/)).toHaveCount(0)
  await panel.getByLabel('Board name').fill('Draft from Jasper')
  await page.getByLabel('Workspace Bot').selectOption('atlas')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(panel.getByLabel('Board name')).toHaveValue('Draft from Jasper')
  const renamed = await board({
    ...other,
    manage: { action: 'rename', revision: original.revision, name: 'Atlas proofs' },
  })
  await button('Save name').click()
  await afterHermes(panel.getByRole('alert')).toContainText('board changed')
  await expect(panel.getByLabel('Board name')).toHaveValue('Draft from Jasper')
  await button('Cancel').click()
  await notify(other.board)
  await afterHermes(select.locator('option:checked')).toHaveText('Atlas proofs')
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('jasper')
  await button('Manage boards').click()
  await button('Delete board').click()
  await panel.getByLabel('Type print-studio to confirm').fill('default')
  await expect(button('Permanently delete board')).toBeDisabled()
  await button('Cancel').click()
  await button('Cancel').click()
  await board({ ...other, manage: { action: 'archive', revision: renamed.revision, confirm: other.board } })
  await notify(other.board)
  await afterHermes(select).toHaveValue('default')
  await expect(select.locator('option')).toHaveCount(1)
  await expect(
    board({ ...other, create: { id: randomUUID(), title: 'No fallback write', body: '' } }),
  ).rejects.toThrow(/no longer available/)
  expect((await board({ profile: 'jasper', board: 'default' })).tasks).toEqual([])
  await rail('Chat').click()
  await expect(draft).toHaveValue('Review print samples tomorrow')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await rail('Search').press('Enter')
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('Kanban')
  await input.press('Enter')
  await afterHermes(select).toHaveValue('default')
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('jasper')
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Review print samples tomorrow')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  await rail('Kanban').click()
  await afterHermes(select).toHaveValue('default')
  await page.getByLabel('Workspace Bot').selectOption('atlas')
  await afterHermes(select).toHaveValue('default')
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('atlas')
  await rail('Chat').click()
  await expect(draft).toHaveValue('Review print samples tomorrow')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
})

test('Execution settings stay with a gated card across moves, feedback, completion and archive', async ({
  hq,
}) => {
  const { page, resize } = hq
  const { panel, button, choice, rail, board, task, notify } = await kanban(hq)
  await resize(520, 500)
  const other = { profile: 'atlas', board: 'default' }
  const {
    tasks: [parent],
  } = await board({ ...other, create: { id: randomUUID(), title: 'Choose paper', body: '' } })
  expect(parent.status).toBe('blocked')
  await rail('Kanban').press('Enter')
  await button('New task').click()
  await panel.getByLabel('Task title').fill('Print sample book')
  await panel.getByLabel('Task details').fill('Make a short print run.')
  await choice('New task assignee').selectOption('jasper')
  await panel.getByText('Depends on (0)').click()
  await panel.locator('.kanban-depends').getByLabel('Choose paper').check()
  await panel.getByLabel('Priority').fill('9')
  await panel.getByLabel('Skills').fill('preflight,  typeset, preflight')
  await panel.getByLabel('Goal mode').check()
  await expect(choice('Starting stage')).toHaveValue('blocked')
  await choice('Starting stage').selectOption('triage')
  await expect(button('Save task')).toBeVisible()
  await choice('Starting stage').selectOption('ready')
  await expect(panel).toContainText('as soon as its dependency is complete')
  expect((await board(other)).tasks).toHaveLength(1)
  await button('Queue task').click()
  await afterHermes(panel.locator('[data-status=todo]')).toContainText('Print sample book')
  await button(/Print sample book/).click()
  await afterHermes(panel).toContainText('Goal mode · preflight · typeset')
  await expect(panel).toContainText('@jasper · Priority 9')
  await expect(button('Requeue with comment')).toHaveCount(0)
  await button('Move').click()
  await expect(choice('Move to stage').locator('[value=ready]')).toHaveCount(0)
  await button('Cancel edit').click()
  await button(/Choose paper/).click()
  await afterHermes(panel).toContainText('Dependent tasks')
  const scope = { ...other, id: parent.id }
  const before = await task(scope)
  await task({ ...scope, change: { action: 'complete', revision: before.revision, text: 'Use linen stock' } })
  await notify('default')
  await afterHermes(panel).toContainText('Use linen stock')
  await afterHermes(button(/Print sample book/)).toContainText('Ready')
  await button(/Print sample book/).click()
  await button('Block').click()
  await panel.getByLabel('Reason').fill('Check margin')
  await button('Block task').click()
  await button('Assign').click()
  await choice('Task assignee').selectOption('atlas')
  await button('Assign task').click()
  await afterHermes(panel).toContainText('Blocked · @atlas')
  await button('Requeue with comment').click()
  await expect(button('Comment and requeue')).toBeDisabled()
  await panel.getByLabel('Reason').fill('Use wider margins')
  await button('Comment and requeue').click()
  await afterHermes(panel).toContainText('Ready · @atlas')
  await expect(panel).toContainText('Use wider margins')
  await button('Move').click()
  await choice('Move to stage').selectOption('triage')
  await button('Move task').click()
  await afterHermes(panel).toContainText('Triage · @atlas')
  await button('Move').click()
  await choice('Move to stage').selectOption('ready')
  await expect(panel).toContainText('Model and tool charges may apply')
  await button('Move task').click()
  await button('Complete').click()
  await panel.getByLabel('Result').fill('Printed all copies')
  await button('Complete task').click()
  await afterHermes(panel).toContainText('Printed all copies')
  await expect(button('Delete task')).toHaveCount(0)
  await button('Archive').click()
  await button('Archive task').click()
  await afterHermes(panel.locator('[data-status=done]')).toContainText('Choose paper')
  await expect(button(/Print sample book/)).toHaveCount(0)
  await button('Undo archive').press('Enter')
  await afterHermes(panel.locator('[data-status=done]')).toContainText('Print sample book')
  await button(/Print sample book/).click()
  await afterHermes(panel).toContainText('Printed all copies')
  await button('Archive').click()
  await button('Archive task').click()
  await afterHermes(button('Undo archive')).toBeVisible()
  await button('Show archived tasks').click()
  await button(/Print sample book/).click()
  await afterHermes(panel).toContainText('Archived · @atlas')
  await expect(panel).toContainText('Goal mode · preflight · typeset')
  await expect(button('Estimate effort')).toHaveCount(0)
  await button('Delete task').click()
  await button('Cancel edit').click()
  await button('Delete task').click()
  await button('Delete permanently').click()
  await afterHermes(panel).toContainText('No archived tasks')
  expect((await board({ ...other, archived: true })).tasks).toEqual([])
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('jasper')
})

test('Editing and unblocking a scheduled card preserves its assignee through review and reopening', async ({
  hq,
}) => {
  const { panel, button, choice, rail, board, task } = await kanban(hq)
  const other = { profile: 'atlas', board: 'default' }
  const {
    tasks: [card],
  } = await board({
    ...other,
    create: { id: randomUUID(), title: 'Print trial', body: '', assignee: 'jasper' },
  })
  const db = new DatabaseSync(join(hq.dir, '.hermes', 'kanban.db'))
  try {
    db.prepare("UPDATE tasks SET status='scheduled',scheduled_until=4102444800 WHERE id=?").run(card.id)
  } finally {
    db.close()
  }
  await rail('Kanban').click()
  await button(/Print trial/).click()
  await afterHermes(panel).toContainText('Scheduled · @jasper')
  await button('Edit task').press('Enter')
  await panel.getByLabel('Title', { exact: true }).fill('Print second trial')
  await panel.getByLabel('Description').fill('Use matte paper')
  await panel.getByLabel('Priority').fill('-2')
  await button('Save task').click()
  await afterHermes(panel).toContainText('Scheduled · @jasper · Priority -2')
  await button('Comment').click()
  await panel.getByLabel('Comment', { exact: true }).fill('Paper delivered')
  await button('Post comment').click()
  await afterHermes(panel).toContainText('Paper delivered')
  await button('Unblock').click()
  await expect(panel).toContainText('Model and tool charges may apply')
  await button('Unblock task').click()
  await afterHermes(panel).toContainText('Ready · @jasper')
  await button('Move').click()
  const lane = choice('Move to stage')
  await expect(lane.locator('[value=running], [value=scheduled]')).toHaveCount(0)
  await lane.selectOption('review')
  await expect(panel).toContainText('Model and tool charges may apply')
  await button('Move task').click()
  await afterHermes(panel).toContainText('Review ·')
  await button('Move').click()
  await expect(lane.locator('option')).toHaveText(['Ready', 'Triage'])
  await expect(lane).toHaveValue('ready')
  await button('Move task').click()
  await afterHermes(panel).toContainText('Ready · @jasper')
  const saved = await task({ ...other, id: card.id })
  expect(saved).toMatchObject({
    title: 'Print second trial',
    body: 'Use matte paper',
    priority: -2,
    assignee: 'jasper',
  })
  expect(saved.comments.map((c) => c.body)).toContain('Paper delivered')
  expect(saved.events.map((e) => e.kind)).toEqual(
    expect.arrayContaining(['unblocked', 'review_requested', 'review_reopened']),
  )
})

test('A running card exposes its run, log and recovery, and can be taken from its worker but not edited', async ({ hq }) => {
  const { dir, page } = hq
  const { panel, button, rail, board, notify, task, watching, sockets } = await kanban(hq)
  const home = join(dir, '.hermes')
  const other = { profile: 'atlas', board: 'proofs' }
  await board({ profile: 'jasper', newBoard: { name: 'Proofs', slug: other.board } })
  const {
    tasks: [card],
  } = await board({ ...other, create: { id: randomUUID(), title: 'Check ink', body: '', assignee: 'atlas' } })
  const root = join(home, 'kanban', 'boards', other.board)
  const db = new DatabaseSync(join(root, 'kanban.db'))
  try {
    // No PID, process or dispatcher. Simulate an interrupted claim in this fixture only.
    const run = db
      .prepare(
        "INSERT INTO task_runs (task_id, profile, status, started_at) VALUES (?, 'atlas', 'running', 100)",
      )
      .run(card.id)
    db.prepare("UPDATE tasks SET status='running', claim_lock='fixture', current_run_id=? WHERE id=?").run(
      run.lastInsertRowid,
      card.id,
    )
  } finally {
    db.close()
  }
  const log = join(root, 'logs', card.id + '.log')
  await mkdir(join(root, 'logs'), { recursive: true })
  await writeFile(log, 'Mixing ink')
  await rail('Kanban').click()
  await expect.poll(() => watching('default')).toBe(true)
  await panel.getByLabel('Kanban board').selectOption(other.board)
  await expect.poll(() => watching('default')).toBe(false)
  await expect.poll(() => watching(other.board)).toBe(true)
  await button(/Check ink/).click()
  await afterHermes(panel).toContainText('atlas · Running')
  // As on the iPhone, a running card can be handed over, moved or finished. Each is reviewed first.
  for (const name of ['Assign', 'Complete', 'Move', 'Block', 'Delete task']) await expect(button(name)).toBeVisible()
  await expect(button('Edit task')).toHaveCount(0)
  const scope = { ...other, id: card.id }
  const active = await task(scope)
  await expect(
    task({ ...scope, change: { action: 'edit', title: 'Changed', body: '', priority: 0, revision: active.revision } }),
  ).rejects.toThrow(/running/)
  await expect(
    board({
      ...other,
      manage: { action: 'archive', revision: (await board(other)).revision, confirm: other.board },
    }),
  ).rejects.toThrow(/workers/)
  await panel.getByText('Worker log', { exact: true }).press('Enter')
  await expect(panel.locator('.kanban-evidence pre')).toHaveText('Mixing ink')
  await writeFile(log, 'Mixing ink\nWaiting for paper')
  await notify(other.board)
  const tail = panel.getByRole('region', { name: 'Worker log' })
  await expect(tail).toContainText('Waiting for paper')
  await page.keyboard.press('Tab')
  await expect(tail).toBeFocused()
  const dropped = sockets.get(other.board)!
  dropped.terminate()
  await writeFile(log, 'Still waiting after disconnect')
  await expect.poll(() => sockets.get(other.board) !== dropped && watching(other.board)).toBe(true)
  await expect(tail).toContainText('Still waiting after disconnect', { timeout: 6000 })
  const win = await hq.app.browserWindow(page)
  try {
    await win.evaluate(({ webContents }) =>
      webContents.send('hq:event', { kind: 'connection', profile: 'default', state: 'online' }),
    )
  } finally {
    await win.dispose()
  }
  await expect.poll(() => watching(other.board)).toBe(true)
  await writeFile(log, 'Reconnected to proofs')
  await notify(other.board)
  await expect(tail).toContainText('Reconnected to proofs')
  await button('Reclaim').click()
  await expect(button('Reclaim task')).toBeDisabled()
  await panel.getByLabel('Reason').fill('Press stopped')
  await button('Reclaim task').click()
  await afterHermes(panel).toContainText('Ready · @atlas')
  await panel.getByText(/^Activity ·/).press('Enter')
  await expect(panel).toContainText('Press stopped')
  await expect(panel).toContainText('atlas · Reclaimed')
  await button('Edit task').click()
  await expect.poll(() => watching(other.board)).toBe(false)
  await panel.getByLabel('Title', { exact: true }).fill('Jasper’s unsaved adjustment')
  const ready = await task(scope)
  await task({
    ...scope,
    change: { action: 'comment', text: 'Atlas changed the ink', revision: ready.revision },
  })
  await button('Save task').click()
  await afterHermes(panel.getByRole('alert')).toContainText('task changed')
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Jasper’s unsaved adjustment')
  await button('Cancel edit').click()
  await button('Refresh task').click()
  await afterHermes(panel).toContainText('Atlas changed the ink')
  await expect(page.getByRole('heading', { name: 'Check ink' })).toBeVisible()
})

test('Evidence stays on its card, confirms upload and labels a shortened preview', async ({ hq }, info) => {
  const { page, resize } = hq
  const { panel, button, rail, board, task } = await kanban(hq)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const other = { profile: 'atlas', board: 'default' }
  const {
    tasks: [card],
  } = await board({ ...other, create: { id: randomUUID(), title: 'Check paper grain', body: '' } })
  const scope = { ...other, id: card.id }
  await rail('Kanban').click()
  await button(/Check paper grain/).click()
  const chooseFile = panel.getByLabel('File or image')
  const upload = button('Upload evidence')
  const document = {
    name: 'paper-notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Linen sample\n'.repeat(6400) + 'Last note'),
  }
  const image = {
    name: 'paper.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvZJQAAAABJRU5ErkJggg==',
      'base64',
    ),
  }
  await button('Attach evidence').click()
  await chooseFile.setInputFiles({ ...document, buffer: Buffer.alloc(0) })
  await expect(panel.getByRole('alert')).toContainText('nonempty file')
  await expect(upload).toBeDisabled()
  await chooseFile.setInputFiles({ ...document, name: 'a'.repeat(201) })
  await expect(panel.getByRole('alert')).toContainText('200 characters')
  await expect(upload).toBeDisabled()
  await chooseFile.setInputFiles({ ...document, buffer: Buffer.alloc(25 * 1024 * 1024 + 1) })
  await expect(panel.getByRole('alert')).toContainText('25 MB')
  await expect(upload).toBeDisabled()
  await chooseFile.setInputFiles(document)
  await expect(upload).toBeEnabled()
  await chooseFile.setInputFiles([])
  await expect(upload).toBeDisabled()
  await button('Cancel edit').click()
  const initial = await task(scope)
  expect(initial.files).toEqual([])
  await button('Attach evidence').click()
  await chooseFile.setInputFiles(document)
  await expect(upload).toBeEnabled()
  await task({
    ...scope,
    change: { action: 'comment', revision: initial.revision, text: 'Waiting for a sample' },
  })
  await upload.click()
  await afterHermes(panel.getByRole('alert')).toContainText('task changed')
  expect(await chooseFile.evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe(document.name)
  expect((await task(scope)).files).toEqual([])
  await button('Cancel edit').click()
  await button('Refresh task').click()
  for (const file of [image, document]) {
    await button('Attach evidence').click()
    await chooseFile.setInputFiles(file)
    await upload.click()
    await afterHermes(button(new RegExp(file.name))).toBeVisible()
  }
  await button('Board').click()
  await button(/Check paper grain/).click()
  await button(/paper.png/).click()
  const preview = panel.getByRole('img', { name: image.name })
  await afterHermes(preview).toBeVisible()
  await expect.poll(() => preview.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1)
  await button('Close preview').click()
  await button(/paper-notes.txt/).click()
  const text = panel.getByRole('region', { name: 'Preview of paper-notes.txt' })
  await afterHermes(text).toBeVisible()
  await expect(text).toContainText('Linen sample')
  await text.press('PageDown')
  await expect.poll(() => text.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(text).not.toContainText('Last note')
  await expect(panel).toContainText('Preview shortened')
  const download = panel.getByRole('link', { name: 'Save file' })
  await expect(download).toHaveAttribute('download', document.name)
  const output = join(hq.dir, 'saved-notes.txt')
  const win = await hq.app.browserWindow(page)
  try {
    await win.evaluate(({ webContents }, path) => {
      webContents.session.once('will-download', (_: unknown, item: DownloadItem) => item.setSavePath(path))
    }, output)
    await download.click()
    await expect
      .poll(() =>
        readFile(output).then(
          (bytes) => bytes.equals(document.buffer),
          () => false,
        ),
      )
      .toBe(true)
  } finally {
    await win.dispose()
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await download.hover()
    await checkPanel(hq)
    await page.screenshot({ path: info.outputPath('kanban-evidence-' + colorScheme + '.png'), scale: 'css' })
  }
  const saved = await task(scope)
  for (const [index, file] of [image, document].entries()) {
    const read = await page.evaluate((q) => window.hq.call('agentCardEvidence', q), {
      ...scope,
      file: saved.files[index].id,
    })
    expect(read).toEqual({ name: file.name, data: file.buffer.toString('base64') })
  }
})

test('Identically titled dependencies stay distinguishable in a compact task editor', async ({ hq }) => {
  const { page, resize } = hq
  const { panel, button, rail, board, choice, task } = await kanban(hq)
  await resize(520, 500)
  const other = { profile: 'atlas', board: 'default' }
  const title = 'Approve proof'
  const add = (body: string) => board({ ...other, create: { id: randomUUID(), title, body } })
  await add('Front cover')
  const { tasks } = await add('Back cover')
  await rail('Kanban').click()
  await button('New task').click()
  await panel.getByLabel('Task title').fill('Prepare cover')
  await choice('New task assignee').selectOption('jasper')
  await panel.getByText('Depends on (0)').click()
  const dependency = panel.locator('.kanban-depends label')
  await expect(dependency.nth(0)).toContainText(tasks[0].id)
  await expect(dependency.nth(1)).toContainText(tasks[1].id)
  await dependency.nth(1).getByRole('checkbox').check()
  await expect(panel).toContainText('Priority (higher first)')
  for (const field of [choice('New task assignee').locator('..'), panel.locator('.kanban-depends')]) {
    expect(await field.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  await checkPanel(hq)
  await button('Save task').press('Enter')
  await afterHermes(button(/Prepare cover/)).toBeVisible()
  const child = (await board(other)).tasks.find((t) => t.title === 'Prepare cover')!
  const detail = await task({ ...other, id: child.id })
  expect(detail.parents.map((p) => p.id)).toEqual([tasks[1].id])
  expect(detail.status).toBe('blocked')
  await button(/Prepare cover/).click()
  await button(/Approve proof/).click()
  await afterHermes(panel).toContainText(tasks[1].body!)
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('jasper')
})

test('Identical card and attachment IDs stay inside the chosen board across profiles and removal', async ({
  hq,
}) => {
  const { dir, page } = hq
  const { panel, button, choice, rail, board, task } = await kanban(hq)
  const id = 'shared-id'
  const profile = 'atlas'
  const create = async (slug: string, ink: string) => {
    await board({ profile, newBoard: { slug, name: ink } })
    const root = join(dir, '.hermes', 'kanban', 'boards', slug)
    const db = new DatabaseSync(join(root, 'kanban.db'))
    try {
      db.prepare(
        "INSERT INTO tasks (id,title,status,priority,created_at) VALUES (?, 'Proof', 'blocked', 0, 1)",
      ).run(id)
    } finally {
      db.close()
    }
    await mkdir(join(root, 'logs'), { recursive: true })
    await writeFile(join(root, 'logs', id + '.log'), 'Worker used ' + ink)
    const scope = { profile, board: slug, id }
    const initial = await task(scope)
    const data = Buffer.from(ink).toString('base64')
    const saved = await task({
      ...scope,
      change: { action: 'attach', revision: initial.revision, name: 'ink.txt', data },
    })
    return { scope, saved }
  }
  const blue = await create('blue', 'Blue')
  const tan = await create('tan', 'Tan')
  expect(blue.saved.files[0].id).toBe(tan.saved.files[0].id)
  await expect(
    task({ ...tan.scope, change: { action: 'comment', text: 'Wrong board', revision: blue.saved.revision } }),
  ).rejects.toThrow(/task changed/)
  await rail('Kanban').click()
  for (const ink of ['Blue', 'Tan']) {
    await choice('Kanban board').selectOption(ink.toLowerCase())
    await button(/Proof/).click()
    await button(/ink.txt/).click()
    await afterHermes(panel.locator('.agent-form.kanban-evidence pre')).toHaveText(ink)
    await panel.getByText('Worker log', { exact: true }).press('Enter')
    await expect(panel.locator('details.kanban-evidence pre')).toHaveText('Worker used ' + ink)
    await expect(panel).not.toContainText('Wrong board')
    await button('Board').click()
  }
  await button('Manage boards').click()
  await button('Delete board').click()
  await panel.getByLabel('Type tan to confirm').fill('tan')
  await board({
    profile,
    board: 'tan',
    create: { id: randomUUID(), title: 'Added during confirmation', body: '' },
  })
  await button('Permanently delete board').click()
  await afterHermes(panel.getByRole('alert')).toContainText('tasks changed')
  await expect(panel.getByLabel('Type tan to confirm')).toHaveCount(0)
  expect((await board({ profile, board: 'tan' })).tasks).toHaveLength(2)
  await button('Delete board').click()
  await panel.getByLabel('Type tan to confirm').fill('tan')
  await expect(panel).toContainText('“Tan” and its 2 tasks')
  await button('Permanently delete board').click()
  await afterHermes(choice('Kanban board')).toHaveValue('default')
  await expect(task(tan.scope)).rejects.toThrow(/active board/)
  expect((await task(blue.scope)).files).toEqual(blue.saved.files)
  const stillThere = await page.evaluate((q) => window.hq.call('agentCardEvidence', q), {
    ...blue.scope,
    file: blue.saved.files[0].id,
  })
  expect(Buffer.from(stillThere.data, 'base64').toString()).toBe('Blue')
})

test('Board archive reviews every page, including changes on the last page of the archive', async ({
  hq,
}) => {
  const { panel, button, rail, board, choice } = await kanban(hq)
  const profile = 'atlas'
  const slug = 'proofs'
  await board({ profile, newBoard: { slug, name: 'Proofs' } })
  await board({ profile, board: slug, create: { id: randomUUID(), title: 'Active proof', body: '' } })
  const db = new DatabaseSync(join(hq.dir, '.hermes', 'kanban', 'boards', slug, 'kanban.db'))
  try {
    db.exec(`WITH RECURSIVE batch(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM batch WHERE n<501)
      INSERT INTO tasks (id,title,status,priority,created_at)
      SELECT 'proof-'||n,'Draft '||n,'archived',0,n FROM batch`)
    await rail('Kanban').click()
    await choice('Kanban board').selectOption(slug)
    await button('Manage boards').click()
    await button('Archive board').click()
    await afterHermes(panel).toContainText('Archive “Proofs” and its 502 tasks')
    await panel.getByLabel('Type proofs to confirm').fill(slug)
    db.exec("UPDATE tasks SET title='Revised draft' WHERE id='proof-501'")
    await button('Confirm archive').click()
    await afterHermes(panel.getByRole('alert')).toContainText('tasks changed')
    await expect(panel.getByLabel('Type proofs to confirm')).toHaveCount(0)
    expect((await board({ profile, board: slug, archived: true, offset: 500 })).tasks[0].title).toBe(
      'Revised draft',
    )
  } finally {
    db.close()
  }
  await button('Archive board').click()
  await panel.getByLabel('Type proofs to confirm').fill(slug)
  await button('Confirm archive').press('Enter')
  await afterHermes(choice('Kanban board')).toHaveValue('default')
})

test('The local read-only gateway still opens shared tasks and evidence without offering edits or estimates', async ({
  hq,
}) => {
  const { page } = hq
  const { panel, button, rail, board, task } = await kanban(hq)
  const other = { profile: 'atlas', board: 'default' }
  const {
    tasks: [card],
  } = await board({ ...other, create: { id: randomUUID(), title: 'Read proof', body: '' } })
  const scope = { ...other, id: card.id }
  const { revision } = await task(scope)
  await task({
    ...scope,
    change: {
      action: 'attach',
      revision,
      name: 'proof.txt',
      data: Buffer.from('Fixture proof').toString('base64'),
    },
  })
  await rail('More').click()
  await page.getByRole('button', { name: 'Gateways', exact: true }).click()
  const access = page.getByRole('switch', { name: 'Read-only gateway' })
  await access.click()
  await expect(access).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await rail('Kanban').click()
  await afterHermes(button('New task')).toBeDisabled()
  await expect(button('New board')).toBeDisabled()
  await button(/Read proof/).click()
  await afterHermes(panel).toContainText('This board is read only.')
  for (const name of ['Comment', 'Move', 'Estimate effort', 'Attach evidence', 'Edit task'])
    await expect(button(name)).toHaveCount(0)
  await button(/proof.txt/).press('Enter')
  await afterHermes(panel.getByRole('region', { name: 'Preview of proof.txt' })).toHaveText('Fixture proof')
})

test('Unfinished archive Undo reviews its original stage, rejects a stale receipt and stays within this board', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  const { panel, button, rail, board, task } = await kanban(hq)
  await resize(520, 500)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (s: string) => (document.body.dataset.copied = s) },
    })
  })
  const where = { profile: 'atlas', board: 'default' }
  const first = await board({ ...where, create: { id: randomUUID(), title: 'Print a calendar', body: '' } })
  const scope = { ...where, id: first.tasks[0].id }
  await rail('Kanban').press('Enter')
  await button(/Print a calendar/).press('Enter')
  await button('Copy task title').press('Enter')
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'Print a calendar')
  await button('Archive').press('Enter')
  await expect(panel).toContainText('start dependent tasks')
  await button('Archive task').press('Enter')
  await button('Undo archive').press('Enter')
  await afterHermes(panel).toContainText('Eligible work can start immediately')
  const stale = await task(scope)
  expect(stale.restoreLane).toBe('blocked')
  const other = await task({
    ...scope,
    change: { action: 'restore', lane: 'blocked', revision: stale.revision },
  })
  expect(other.status).toBe('blocked')
  await task({ ...scope, change: { action: 'archive', from: other.status, revision: other.revision } })
  await checkPanel(hq)
  await page.screenshot({ path: info.outputPath('kanban-restore-review.png') })
  await button('Restore to Blocked').press('Enter')
  await afterHermes(panel.getByRole('alert')).toContainText('task changed')
  expect((await task(scope)).status).toBe('archived')
  await button('Dismiss archive notice').press('Enter')
  await button('Show archived tasks').press('Enter')
  await button(/Print a calendar/).press('Enter')
  await button('Restore to Blocked').press('Enter')
  await button('Restore task').press('Enter')
  await afterHermes(panel).toContainText('Blocked · Unassigned')
  expect((await task(scope)).status).toBe('blocked')
  await button('Board').click()
  await afterHermes(panel).toContainText('No archived tasks')
  await button('Show active tasks').press('Enter')
  await afterHermes(button(/Print a calendar/)).toBeVisible()
})
