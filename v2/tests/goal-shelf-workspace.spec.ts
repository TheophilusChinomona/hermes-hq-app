import { test, expect, Fixture } from './support/fixture'
import { close, openTasks, type Row } from './support/remote-tasks'

test.skip(process.platform === 'linux', 'Remote Tasks is a Mac and Windows workspace destination.')

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString()
/** A due date is a calendar day here, not in UTC, which is already tomorrow in a western evening. */
const day = (days: number) => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}
const goal = (id: string, more: object): Row => ({
  id,
  rev: 1,
  title: id,
  status: 'active',
  helpers: [],
  milestones: [],
  created_at: ago(10),
  ...more,
})
const task = (id: string, title: string, more: object): Row => ({
  id,
  title,
  rev: 1,
  status: 'open',
  who: 'me',
  created_by: 'you',
  ...more,
})

test('Today leads with the active goals, and the goals list shows pace, the next task, a menu and your order', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  try {
    const { remote, panel, store, item } = await openTasks(app, page, studio, {
      goals: [
        goal('shelf', {
          title: 'Build a shelf',
          position: 2,
          color: 'green',
          lead: 'jasper',
          helpers: ['atlas'],
          due: day(10),
          milestones: [
            { id: 'cut', title: 'Cut', done: true },
            { id: 'sand', title: 'Sand', done: false },
          ],
        }),
        goal('songs', { title: 'Learn three songs', position: 1, color: 'pink', due: day(2) }),
        goal('swim', { title: 'Swim a mile', position: 3, created_at: ago(40) }),
        goal('book', { title: 'Bind a book', position: 4 }),
        goal('garden', { title: 'Plant a garden', status: 'paused', status_at: '2026-01-05T12:00:00Z' }),
        goal('kite', { title: 'Fly a kite', status: 'achieved', status_at: ago(3) }),
      ],
      tasks: [
        task('grit', 'Buy fine grit', { goal: 'shelf', milestone: 'sand' }),
        task('one', 'Tune up', { goal: 'songs', position: 1, status: 'done', done_at: ago(1) }),
        task('two', 'First verse', { goal: 'songs', position: 2 }),
        task('three', 'Second verse', { goal: 'songs', position: 3 }),
        task('four', 'Bridge', { goal: 'songs', position: 4 }),
        task('lanes', 'Check the lanes', { goal: 'swim', created_at: ago(30) }),
      ],
    })
    const button = (name: string | RegExp) =>
      panel.getByRole('button', { name, exact: typeof name === 'string' })
    const shelf = panel.getByRole('region', { name: 'Goals', exact: true })
    const lines = shelf.locator('.row')
    await expect(lines).toHaveCount(3)
    await expect(lines.nth(0)).toContainText('Learn three songs')
    await expect(lines.nth(0)).toContainText('1 of 4 · by ')
    await expect(lines.nth(0)).toHaveAttribute('title', 'Next: First verse')
    await expect(lines.nth(2)).toContainText('Nothing has moved in 40 days')
    await remote.screenshot({ path: info.outputPath('today.png'), scale: 'css' })
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await remote.screenshot({ path: info.outputPath('today-light.png'), scale: 'css' })
    // A fold stays on this device.
    await shelf.getByRole('button', { name: 'Hide Goals' }).click()
    await expect(lines).toHaveCount(0)
    await expect(shelf).toContainText('Goals4')
    await button('Inbox').click()
    await expect(shelf).toHaveCount(0)
    await button('Today').click()
    await expect(lines).toHaveCount(0)
    await shelf.getByRole('button', { name: 'Show Goals' }).click()
    await lines.nth(1).click()
    await expect(panel.getByLabel('Goal title')).toHaveValue('Build a shelf')
    await expect(panel).toContainText('1 of 2 milestones · on pace · 10 days left')
    await button('Back to goals').click()

    const row = (id: string) =>
      panel.locator('.goal-row').filter({ has: remote.locator('[data-goal="' + id + '"]') })
    await expect(row('songs')).toContainText('1 of 4 tasks · by ')
    await expect(row('songs').locator('.goal-pace')).toHaveClass(/behind/)
    await expect(row('shelf').locator('.goal-pace')).toHaveText('on pace')
    await expect(row('shelf').locator('.goal-team > *')).toHaveCount(2)
    await expect(row('shelf').locator('.goal-next')).toContainText('Buy fine grit')
    await expect(row('garden')).toContainText('Paused Jan 5')
    await expect(row('kite')).toHaveCount(0)
    await button('Show Achieved').click()
    await expect(row('kite')).toBeVisible()
    await remote.screenshot({ path: info.outputPath('goals-light.png'), scale: 'css' })
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await remote.screenshot({ path: info.outputPath('goals.png'), scale: 'css' })

    // The next task is ticked from the list.
    await row('songs').getByRole('button', { name: 'Mark First verse Done' }).click()
    await expect.poll(async () => (await store()).tasks.find((t) => t.id === 'two')!.status).toBe('done')
    await expect(row('songs').locator('.goal-next')).toContainText('Second verse')

    const read = async (id: string) => (await store()).goals.find((g) => g.id === id)!
    const menu = async (id: string, name: string) => {
      await expect(row(id).getByRole('button').first()).toBeEnabled()
      await row(id).locator('[data-goal]').click({ button: 'right' })
      await item(name).click()
    }
    await row('shelf').locator('[data-goal]').click({ button: 'right' })
    await expect(remote.getByRole('menuitem')).toHaveText([
      'Open Goal',
      'Bots…',
      'Add to Favorites',
      'Pause',
      'Mark Achieved',
      'Let It Go',
      'Move Up',
      'Move Down',
      'Delete Goal…',
    ])
    await remote.screenshot({ path: info.outputPath('menu.png'), scale: 'css' })
    await item('Add to Favorites').click()
    const favorite = () =>
      remote.evaluate(() =>
        JSON.parse(localStorage.getItem('hq.settings') || '{}').quickBoard?.tiles.filter(
          (t: { kind: string }) => t.kind === 'goal',
        ),
      )
    await expect
      .poll(favorite)
      .toEqual([
        expect.objectContaining({
          kind: 'goal',
          goalId: 'shelf',
          goalName: 'Build a shelf',
          name: 'Build a shelf',
          wide: true,
        }),
      ])
    await menu('shelf', 'Remove from Favorites')
    await expect.poll(favorite).toEqual([])
    await menu('shelf', 'Pause')
    await expect.poll(async () => (await read('shelf')).status).toBe('paused')
    await menu('shelf', 'Resume')
    await expect.poll(async () => (await read('shelf')).status).toBe('active')
    await menu('shelf', 'Bots…')
    await expect(panel.getByLabel('Lead Bot')).toBeFocused()
    await button('Back to goals').click()

    // Only the goal that moved is written.
    const before = (await store()).writes.length
    await row('swim').dragTo(row('songs'))
    const order = () =>
      panel
        .locator('.goal-row [data-goal]')
        .evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.goal))
    await expect.poll(async () => (await order()).slice(0, 4)).toEqual(['swim', 'songs', 'shelf', 'book'])
    await expect(row('swim').locator('[data-goal]')).toBeFocused()
    await remote.keyboard.press('Alt+ArrowDown')
    await expect.poll(async () => (await order()).slice(0, 4)).toEqual(['songs', 'swim', 'shelf', 'book'])
    const { writes } = await store()
    expect(writes.slice(before).map((w) => [w.path, Object.keys(w.body)])).toEqual([
      ['/goals/swim', ['rev', 'position']],
      ['/goals/swim', ['rev', 'position']],
    ])
    expect((await read('swim')).position).toBe(1.5)
    await (await app.browserWindow(remote)).evaluate((win) => win.setContentSize(520, 500))
    expect(
      await panel.locator('.tasks-workspace').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0)
    await remote.screenshot({ path: info.outputPath('goals-small.png'), scale: 'css' })
  } finally {
    close(studio)
  }
})

test('a task opens its goal, takes tags already in use, and the Logbook searches finished work alone', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  try {
    const { remote, panel, store } = await openTasks(app, page, studio, {
      tasks: [
        task('ink', 'Order ink', { tags: ['Print', 'home'], goal: 'book-goal' }),
        task('proof', 'Read the proof', { tags: ['print'] }),
        task('old', 'Order paper', { status: 'done', done_at: ago(0) }),
        task('older', 'Sweep up', { status: 'done', done_at: ago(1) }),
      ],
    })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    await button('Inbox').click()
    await panel.locator('[data-task="ink"]').click()
    const tags = panel.getByRole('group', { name: 'Existing Tags' })
    await expect(tags.getByRole('button')).toHaveText(['Print', 'home'])
    await tags.getByRole('button', { name: 'home' }).click()
    await expect(panel.getByLabel('Tags', { exact: true })).toHaveValue('Print')
    await panel.getByLabel('Tags', { exact: true }).fill('Print, new, ho')
    await expect(tags.getByRole('button')).toHaveText(['home'])
    await remote.screenshot({ path: info.outputPath('tags.png'), scale: 'css' })
    await tags.getByRole('button', { name: 'home' }).click()
    await button('Save task').click()
    await expect
      .poll(async () => (await store()).tasks.find((t) => t.id === 'ink')!.tags)
      .toEqual(['Print', 'new', 'home'])
    await panel.locator('[data-task="ink"]').click()
    await button('Open Goal').click()
    await expect(panel.getByLabel('Goal title')).toHaveValue('Bind a sample book')
    await button('Tasks').click()
    await button('Logbook').click()
    const search = panel.getByRole('searchbox', { name: 'Search Completed Tasks' })
    await search.fill('order')
    await expect(panel.locator('[data-task]')).toHaveCount(1)
    await expect(panel.locator('[data-task="old"]')).toBeVisible()
    await expect(button('Logbook')).toHaveAttribute('aria-pressed', 'true')
    await remote.screenshot({ path: info.outputPath('logbook.png'), scale: 'css' })
  } finally {
    close(studio)
  }
})

test('a separate Tasks window shows a Bot’s browser question and hands its requests to the main window', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  try {
    const { remote, panel, store } = await openTasks(app, page, studio, {
      goals: [
        goal('draw', { title: 'Draw every day', lead: 'jasper' }),
        goal('paint', {
          title: 'Paint the fence',
          lead: 'jasper',
          milestones: [{ id: 'm', title: 'Sand', done: false }],
        }),
      ],
      offers: [
        {
          id: 'plan1',
          rev: 0,
          kind: 'plan',
          state: 'new',
          bot: 'jasper',
          goal: 'draw',
          title: 'Draw every day',
          tasks: [],
          milestones: [{ title: 'Buy paper' }],
        },
      ],
      tasks: [
        task('proof', 'Check the proof', {
          who: 'together',
          bot: 'jasper',
          chat: { profile: 'jasper', session_id: 'jasper-main' },
        }),
      ],
    })
    await panel.getByRole('button', { name: 'Task actions' }).click()
    const opened = app.waitForEvent('window')
    await remote.getByRole('menuitem', { name: 'Open Tasks in a separate window' }).click()
    const child = await opened
    child.setDefaultTimeout(9000)
    await expect(child.locator('html')).toHaveAttribute('data-utility', 'tasks')
    await child.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    const tasks = child.getByRole('main', { name: 'Tasks', exact: true })
    const button = (name: string) => tasks.getByRole('button', { name, exact: true })
    const view = async (name: string) => {
      const picker = tasks.getByRole('button', { name: /^Task views, / })
      if (await picker.isVisible()) {
        await picker.click()
        await child.getByRole('menuitem', { name: new RegExp('^' + name) }).click()
      } else await button(name).click()
    }
    await view('Inbox')
    await tasks.locator('[data-task="proof"]').click()
    const ask = tasks.locator('.task-browser-ask')
    await expect(tasks.getByRole('button', { name: 'Watch Browser' })).toBeVisible()
    await expect(ask).toHaveCount(0)
    const event = {
      kind: 'browserActivity',
      rows: [
        {
          profile: 'jasper',
          driver: 'jasper-main',
          asking: true,
          ask: 'Enter the code from your phone',
          control: 'bot',
          active: true,
          agentAt: 1,
        },
      ],
    }
    await (
      await app.browserWindow(child)
    ).evaluate((win, event) => win.webContents.send('hq:event', event), event)
    await expect(ask).toContainText('Jasper needs you in its browser')
    await expect(ask).toContainText('Enter the code from your phone')
    await child.screenshot({ path: info.outputPath('detached.png'), scale: 'css' })
    const viewer = app.waitForEvent('window')
    await ask.getByRole('button', { name: 'Watch Browser' }).click()
    const watching = await viewer
    await expect(watching.getByRole('dialog', { name: 'Watch Jasper’s browser' })).toBeVisible()
    await watching.close()

    const prompts = () => studio.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params)
    await button('Cancel').click()
    await view('Suggestions')
    await button('Accept proposal').click()
    await expect.poll(() => prompts().length).toBe(1)
    expect(prompts()[0]).toMatchObject({ display_kind: 'hidden' })
    expect(prompts()[0].text).toContain('I took your plan for “Draw every day”')
    studio.complete('jasper', 'Paper is ordered.', String(prompts()[0].session_id))

    await button('Tasks').click()
    await view('Goals')
    await tasks
      .getByRole('button', { name: /Paint the fence/ })
      .first()
      .click()
    await button('Ask for an Update').click()
    await expect.poll(() => prompts().length).toBe(2)
    expect(prompts()[1]).toMatchObject({ display_kind: 'hidden' })
    expect(prompts()[1].text).toContain('update where it stands and its Goal Page')
    await expect(remote.getByText('Asked Jasper for an update.')).toBeVisible()
    const paint = (await store()).goals.find((g) => g.id === 'paint')!
    expect(paint.chat).toMatchObject({ session_id: prompts()[1].session_id })
  } finally {
    close(studio)
  }
})
