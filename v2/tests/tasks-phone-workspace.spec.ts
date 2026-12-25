import { test, expect, Fixture } from './support/fixture'
import { close, openTasks } from './support/remote-tasks'
import { taskAction } from './support/tasks'

test.skip(process.platform === 'linux', 'Remote Tasks is a Mac and Windows workspace destination.')

test('views are counted, lists move, old Bot tasks can be kept, and Just Me shows only your own', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  try {
    const { remote, panel, store, item } = await openTasks(app, page, studio)
    const views = panel.getByRole('group', { name: 'Task views' })
    const view = (name: string) => views.getByRole('button', { name, exact: true })
    await expect(view('Today')).toContainText('1')
    await expect(view('Inbox')).toContainText('4')
    await expect(view('Goals')).toContainText('2')
    await expect(view('Upcoming').locator('small')).toHaveCount(0)

    await view('Shop').click({ button: 'right' })
    await expect(item('Move Down')).toHaveCount(0)
    await item('Move Up').click()
    await expect
      .poll(async () => (await store()).sections.map((s) => s.name))
      .toEqual(['Home', 'Shop', 'Work'])
    await expect(view('Shop')).toBeEnabled()
    await view('Home').press('Shift+F10')
    await expect(item('Move Up')).toHaveCount(0)
    await item('Move Down').press('Enter')
    await expect
      .poll(async () => (await store()).sections.map((s) => s.name))
      .toEqual(['Shop', 'Home', 'Work'])
    expect((await store()).sections[1].color).toBe('blue')

    await view('Inbox').click()
    const stale = panel.locator('.task-group').filter({ hasText: 'Still Need These?' })
    await expect(stale).toContainText('nobody touched them for 2 weeks')
    await expect(stale).toContainText('Added by Jasper')
    await remote.screenshot({ path: info.outputPath('stale.png'), scale: 'css' })
    await stale.getByRole('button', { name: 'Keep Compare three printers' }).click()
    await expect(stale).toHaveCount(0)
    await expect(panel.getByText('Compare three printers')).toBeVisible()
    expect((await store()).writes.filter((w) => w.path === '/tasks/stale').map((w) => w.body)).toEqual([
      { rev: 1 },
    ])

    await panel.getByRole('button', { name: 'Sort and filter tasks' }).click()
    await panel.getByLabel('Filter by Bot').selectOption({ label: 'Just Me' })
    await expect(panel.getByText('Sort the drawer')).toBeVisible()
    await expect(panel.getByText('Choose the thread')).toHaveCount(0)
  } finally {
    close(studio)
  }
})

test('several tasks lose their dates at once, or move into a list made on the spot', async ({
  hq: { page, app },
}) => {
  const studio = new Fixture()
  try {
    const { remote, panel, store } = await openTasks(app, page, studio)
    const pick = async (view: string) => {
      await panel
        .getByRole('group', { name: 'Task views' })
        .getByRole('button', { name: view, exact: true })
        .click()
      await taskAction(remote, 'Select tasks')
      await panel.getByRole('button', { name: 'Select all shown' }).click()
    }
    const task = async (id: string) => (await store()).tasks.find((t) => t.id === id)!
    await pick('Inbox')
    const action = panel.getByLabel('Bulk action')
    await expect(action.locator('option', { hasText: 'No Date' })).toHaveCount(0)
    await action.selectOption({ label: 'Move to list' })
    await panel.getByLabel('Move to list', { exact: true }).selectOption({ label: 'New List…' })
    await expect(panel.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await panel.getByLabel('List name').fill('Studio')
    await panel.getByLabel('List name').press('Enter')
    await expect(action).toHaveCount(0)
    const made = (await store()).sections.find((s) => s.name === 'Studio')!
    const moved = (await store()).tasks.filter((t) => t.section === made.id)
    expect(moved.map((t) => t.id).sort()).toEqual(['plain', 'shared', 'stale', 'swatch'])
    expect(new Set(moved.map((t) => t.position)).size).toBe(4)

    await pick('Work')
    await action.selectOption({ label: 'No Date' })
    await panel.getByRole('button', { name: 'Apply' }).click()
    await expect.poll(async () => (await task('late')).due).toBeNull()
    expect((await task('late')).section).toBe('work')
  } finally {
    close(studio)
  }
})

test('a goal takes tasks under its milestones, and its lead is asked for a plan in the goal’s own chat', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  try {
    const { remote, panel, store, item, change } = await openTasks(app, page, studio)
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    const task = async (title: string) => (await store()).tasks.find((t) => t.title === title)
    await button('Goals').click()
    await panel.getByRole('button', { name: /Bind a sample book/ }).click()
    const group = (name: string) =>
      panel.locator('.task-group').filter({ has: remote.getByText(name, { exact: true }) })
    await expect(group('Paper stock')).toContainText('0 of 1')
    await button('Add a Task · Cover').click()
    const field = panel.getByRole('textbox', { name: 'Add a Task · Cover' })
    await field.fill('Cut the boards by Friday')
    await field.press('Enter')
    await expect(field).toHaveValue('')
    await expect(field).toBeFocused()
    // The words are kept as typed. Nothing is read into them.
    await expect
      .poll(() => task('Cut the boards by Friday'))
      .toMatchObject({ who: 'me', goal: 'book-goal', milestone: 'cover' })
    expect((await task('Cut the boards by Friday'))!.due).toBeUndefined()
    await field.fill('Order spare thread')
    await field.press('Enter')
    const added = remote.getByRole('status').filter({ hasText: 'Added “Order spare thread”' })
    await added.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => task('Order spare thread')).toBeUndefined()
    await expect(added).toHaveCount(0)
    expect(await task('Cut the boards by Friday')).toBeTruthy()
    await field.focus()
    await field.press('Escape')
    const swatch = group('Paper stock').getByRole('button', { name: 'Options for Order swatches' })
    await swatch.click()
    await remote.screenshot({ path: info.outputPath('goal-tasks.png'), scale: 'css' })
    await item(/^Milestone/).click()
    await remote.getByRole('menuitemradio', { name: 'Cover' }).click()
    await expect(group('Cover')).toContainText('Order swatches')
    await group('Cover').getByRole('button', { name: 'Complete Order swatches' }).click()
    await expect(group('Cover')).toContainText('1 of 2')
    await group('Cover').locator('.task-row').filter({ hasText: 'Cut the boards' }).click({ button: 'right' })
    await item('Remove from Goal').click()
    await expect(panel.getByText('Cut the boards by Friday')).toHaveCount(0)
    expect(await task('Cut the boards by Friday')).toMatchObject({ goal: null, milestone: null })

    await group('Cover').scrollIntoViewIfNeeded()
    await remote.screenshot({ path: info.outputPath('goal-groups.png'), scale: 'css' })
    await button('Back to goals').click()
    await panel.getByRole('button', { name: /Draw every day/ }).click()
    const chat = panel.getByRole('region', { name: 'Goal chat with Jasper' })
    await expect(chat).toContainText('No plan yet')
    const prompts = () =>
      studio.calls.filter((c) => c.method === 'prompt.submit').map((c) => String(c.params.text))
    await chat.getByRole('button', { name: 'Ask Jasper for a Plan' }).click()
    await expect.poll(async () => prompts().length).toBe(1)
    expect(prompts()[0]).toContain('In my words: “Draw every day”.')
    const link = (await store()).goals[0].chat as { profile: string; session_id: string }
    expect(link.profile).toBe('jasper')
    expect(studio.hiddenGroupSessions.has(link.session_id)).toBe(true)
    // The bubble keeps your words. The request around them stays out of sight.
    await expect(chat).toContainText('You: Draw every day')
    await expect(chat).not.toContainText('goals_offer')
    await remote.screenshot({ path: info.outputPath('goal-chat.png'), scale: 'css' })
    studio.complete('jasper', 'How much time a week?', link.session_id)
    await expect(chat).toContainText('How much time a week?')
    await chat.getByRole('button', { name: 'Ask Jasper for a Plan' }).click()
    await expect(remote.getByText('Already asked Jasper for a plan.')).toBeVisible()
    await chat.getByRole('textbox', { name: 'Message Jasper about this goal' }).fill('Two hours')
    await chat.getByRole('button', { name: 'Send to Jasper' }).click()
    await expect.poll(async () => prompts().length).toBe(2)
    // Only the first words carry the goal.
    expect(prompts()[1]).toBe('Two hours')
    expect(studio.calls.filter((c) => c.method === 'session.create')).toHaveLength(1)
    // The lead's plan shows on the open goal as soon as its turn ends.
    const { goals, rev } = await store()
    await change({
      rev: rev + 1,
      goals: [
        {
          ...goals[0],
          rev: goals[0].rev + 1,
          milestones: [{ id: 'ten', title: 'First ten pages', done: false }],
        },
        goals[1],
      ],
    })
    studio.complete('jasper', 'The plan is on your goal', link.session_id)
    await expect(group('First ten pages')).toBeVisible()
    await expect(chat).not.toContainText('No plan yet')
    await expect(panel.getByLabel('Milestone 1', { exact: true })).toHaveValue('First ten pages')
    await chat.getByRole('button', { name: 'Continue goal chat' }).click()
    await expect(remote.getByText('Two hours', { exact: true }).first()).toBeVisible()
  } finally {
    close(studio)
  }
})

test('Bots look for ideas on request, and a dismissed idea comes back', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  try {
    const { remote, panel, store, change } = await openTasks(app, page, studio)
    await panel.getByRole('button', { name: 'Suggestions', exact: true }).click()
    await expect(panel).toContainText('Looked 3 h ago')
    await panel.getByRole('button', { name: 'Dismiss', exact: true }).click()
    const undo = remote.locator('.task-undo')
    await expect(undo).toContainText('Dismissed')
    await expect(panel).toContainText(/Jasper looks again at 7:30/)
    await undo.getByRole('button', { name: 'Undo' }).click()
    await expect(panel.getByText('Renew the pass')).toBeVisible()
    await expect(undo).toHaveCount(0)
    await panel.getByRole('button', { name: 'Look Now' }).click()
    await expect(panel).toContainText('Looking…')
    await remote.screenshot({ path: info.outputPath('looking.png'), scale: 'css' })
    const { ideas } = await store()
    await change({
      looking: false,
      ranAt: new Date().toISOString(),
      ideas: [...ideas, { ...ideas[0], id: 'idea2', title: 'Plan dinners' }],
    })
    await expect(panel.getByText('Plan dinners')).toBeVisible({ timeout: 12_000 })
    await expect(panel).toContainText('Looked just now')
    expect((await store()).writes.map((w) => w.path).filter((p) => p !== '/status')).toEqual([
      '/tasks/ideas/idea/dismiss',
      '/tasks/ideas/idea/restore',
      '/tasks/ideas/run',
    ])
  } finally {
    close(studio)
  }
})
