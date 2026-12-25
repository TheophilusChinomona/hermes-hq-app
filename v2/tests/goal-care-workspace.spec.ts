import { test, expect, Fixture } from './support/fixture'
import { close, openTasks, type Row } from './support/remote-tasks'

test.skip(process.platform === 'linux', 'Remote Tasks is a Mac and Windows workspace destination.')

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString()
const goal = (id: string, more: object): Row => ({
  id,
  rev: 1,
  title: id,
  status: 'active',
  helpers: [],
  milestones: [],
  created_at: ago(1),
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

test('a stalled or finished goal asks one question, and each answer is saved', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  try {
    const { remote, panel, store } = await openTasks(app, page, studio, {
      goals: [
        goal('guitar', { title: 'Learn three songs', created_at: ago(40), color: 'pink' }),
        goal('sketch', { title: 'Fill a sketchbook', created_at: ago(40), lead: 'jasper' }),
        goal('shelf', {
          title: 'Build a shelf',
          milestones: [
            { id: 'cut', title: 'Cut the boards', done: false },
            { id: 'sand', title: 'Sand them', done: false },
          ],
          lead: 'jasper',
          offer: { kind: 'done', what: 'sand', by: 'jasper', text: 'the photos show it.' },
        }),
      ],
      tasks: [
        task('lesson', 'Finish lesson 2', { goal: 'guitar', created_at: ago(30) }),
        task('page', 'Draw a page', { goal: 'sketch', created_at: ago(30) }),
        task('boards', 'Cut six boards', {
          goal: 'shelf',
          milestone: 'cut',
          status: 'done',
          done_at: ago(1),
        }),
      ],
    })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    const read = async (id: string) => (await store()).goals.find((g) => g.id === id)!
    const card = (name: string) => panel.getByRole('region', { name, exact: true })
    await button('Goals').click()
    await expect(panel.getByRole('button', { name: /Learn three songs/ })).toContainText(
      'Nothing has moved in 40 days',
    )
    await expect(panel.getByRole('button', { name: /Build a shelf/ })).not.toContainText('Nothing has moved')
    await remote.screenshot({ path: info.outputPath('goals.png'), scale: 'css' })

    // With no lead, a smaller step is yours to write.
    await panel.getByRole('button', { name: /Learn three songs/ }).click()
    const stall = card('Stalled goal')
    await expect(stall).toContainText('The next task, “Finish lesson 2”, has been open since')
    await expect(panel.getByRole('combobox', { name: 'Color', exact: true })).toHaveValue('pink')
    await remote.screenshot({ path: info.outputPath('stalled.png'), scale: 'css' })
    await stall.getByRole('button', { name: 'Smaller Step' }).click()
    await expect(panel.getByRole('textbox', { name: 'Add a Task' })).toBeFocused()
    await remote.keyboard.press('Escape')
    await stall.getByRole('button', { name: 'Keep Going' }).click()
    await expect(stall).toHaveCount(0)
    await expect.poll(async () => (await read('guitar')).kept_at).toBeTruthy()
    const { writes } = await store()
    expect(writes.filter((w) => w.path === '/goals/guitar').map((w) => w.body)).toEqual([
      { rev: 1, keep: true },
    ])
    await panel.getByRole('combobox', { name: 'Color', exact: true }).selectOption('Teal')
    await expect(panel.getByText('Goal details')).toBeVisible()
    await button('Save goal').click()
    await expect.poll(async () => (await read('guitar')).color).toBe('teal')

    // A lead is asked in the goal's own chat. The bubble keeps the short words.
    await panel.getByRole('button', { name: /Fill a sketchbook/ }).click()
    await stall.getByRole('button', { name: 'Smaller Step' }).click()
    const prompts = () => studio.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params)
    await expect.poll(() => prompts().length).toBe(1)
    expect(prompts()[0].text).toContain(
      "Nothing has moved on “Fill a sketchbook” in 40 days. The next task, “Draw a page”, hasn't been done.",
    )
    const chat = panel.getByRole('region', { name: 'Goal chat with Jasper' })
    await expect(chat).toContainText('You: A smaller first step, please')
    const link = (await read('sketch')).chat as { session_id: string }
    studio.complete('jasper', 'Draw one line today.', link.session_id)
    await expect(chat).toContainText('Draw one line today.')
    // An update is asked for quietly.
    await button('Ask for an Update').click()
    await expect(remote.getByText('Asked Jasper for an update.')).toBeVisible()
    await expect.poll(() => prompts().length).toBe(2)
    expect(prompts()[1]).toMatchObject({ display_kind: 'hidden', session_id: link.session_id })
    expect(prompts()[1].text).toContain('update where it stands and its Goal Page')
    await expect(chat).not.toContainText('Please look at where')
    studio.complete('jasper', 'Two pages are done.', link.session_id)
    await expect(chat).toContainText('Two pages are done.')
    await stall.getByRole('button', { name: 'Pause' }).click()
    await expect(panel.getByLabel('Goal status')).toHaveValue('paused')
    await expect(stall).toHaveCount(0)

    await button('Back to goals').click()
    await panel.getByRole('button', { name: /Build a shelf/ }).click()
    const offer = card('Looks finished'),
      lead = card('Jasper thinks this looks done')
    await expect(offer).toContainText('That was the last task in Cut the boards. Mark it done?')
    await expect(lead).toContainText('Jasper thinks Sand them looks done: the photos show it. Mark it done?')
    await remote.screenshot({ path: info.outputPath('finished.png'), scale: 'css' })
    await lead.getByRole('button', { name: 'Not Yet' }).click()
    await expect(lead).toHaveCount(0)
    await expect.poll(async () => ((await read('shelf')).offer as { kept?: boolean }).kept).toBe(true)
    await offer.getByRole('button', { name: 'Mark Done' }).click()
    await expect(offer).toHaveCount(0)
    await panel.getByLabel('Complete milestone Sand them').check()
    await button('Save goal').click()
    await panel.getByRole('button', { name: /Build a shelf/ }).click()
    await expect(offer).toContainText('Every milestone is done. Mark this goal achieved?')
    await offer.getByRole('button', { name: 'Not Yet' }).click()
    await expect(offer).toHaveCount(0)
    await button('Back to goals').click()
    await panel.getByRole('button', { name: /Build a shelf/ }).click()
    await expect(panel.getByLabel('Goal title')).toBeVisible()
    await expect(offer).toHaveCount(0)
    expect((await read('shelf')).status).toBe('active')
  } finally {
    close(studio)
  }
})

test('a Bot reads a goal’s number until you take it over, and the goal page is drawn', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  try {
    const measure = {
      unit: 'testers',
      start: 0,
      target: 1000,
      now: 340,
      at: ago(3),
      checked_at: new Date().toISOString(),
      source: { bot: 'jasper', what: 'TestFlight' },
    }
    const { remote, panel, store, change } = await openTasks(app, page, studio, {
      goals: [goal('launch', { title: 'Reach 1,000 testers', lead: 'jasper', helpers: ['atlas'], measure })],
      pages: {
        launch:
          '<!doctype html><html><head><style>h1{color:rgb(1,2,3)}</style><script>document.body.innerHTML="bad"</script></head><body><h1>Reach 1,000 testers</h1><svg width="80" height="20" role="img" aria-label="By week"><rect width="40" height="20"/></svg><table><tr><td>Week 2</td></tr></table></body></html>',
      },
    })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    const read = async () => (await store()).goals[0].measure as typeof measure
    const writes = async () =>
      (await store()).writes.filter((w) => w.path === '/goals/launch').map((w) => w.body)
    const open = () => panel.getByRole('button', { name: /Reach 1,000 testers/ }).click()
    await button('Goals').click()
    await open()
    await expect(panel).toContainText(/Read by Jasper · TestFlight · \d/)
    const current = panel.getByLabel('Current value')
    await expect(current).not.toBeEditable()
    await panel.getByLabel('Number From').selectOption({ label: 'Atlas' })
    await panel.getByLabel('Where Does Atlas Read It?').fill('Beta list')
    await remote.screenshot({ path: info.outputPath('number.png'), scale: 'css' })
    await button('Save goal').click()
    await expect.poll(async () => (await read()).source).toEqual({ bot: 'atlas', what: 'Beta list' })
    await open()
    await panel.getByLabel('Why this matters').fill('For the launch')
    // The Bot looks at the number again meanwhile. Your words stay and can be saved.
    const now = await store()
    await change({
      rev: now.rev + 1,
      goals: [
        {
          ...now.goals[0],
          rev: now.goals[0].rev + 1,
          measure: { ...(now.goals[0].measure as object), checked_at: ago(0) },
        },
      ],
    })
    await button('Save goal').click()
    // The page can say the same of its own copy until the list is read again.
    await expect(panel.locator('.feedback[role="alert"]')).toContainText('changed in HQ')
    await expect(panel.getByLabel('Why this matters')).toHaveValue('For the launch')
    await button('Save goal').click()
    await expect.poll(async () => (await store()).goals[0].why).toBe('For the launch')
    // An unchanged number stays out, so it never counts as progress.
    expect((await writes()).at(-1)).not.toHaveProperty('measure')
    await open()
    await button('Set It Myself').click()
    const dialog = remote.getByRole('dialog', { name: 'Set It Yourself?' })
    await expect(dialog).toContainText(
      'Atlas reads this number from Beta list. If you set it, the number is yours from now on and Atlas stops reading it.',
    )
    await dialog.getByRole('button', { name: 'Set It Myself' }).click()
    await expect(current).toBeEditable()
    await current.fill('350')
    await button('Save goal').click()
    await expect.poll(async () => (await read()).source).toBe('you')
    expect((await read()).now).toBe(350)

    await open()
    await button('View goal page').click()
    const frame = panel.frameLocator('iframe[title="Goal Page"]')
    await expect(frame.getByRole('heading', { name: 'Reach 1,000 testers' })).toHaveCSS(
      'color',
      'rgb(1, 2, 3)',
    )
    await expect(frame.getByRole('img', { name: 'By week' })).toBeVisible()
    await expect(frame.getByRole('cell', { name: 'Week 2' })).toBeVisible()
    await expect(button('Save Goal Page…')).toBeVisible()
    await remote.screenshot({ path: info.outputPath('page.png'), scale: 'css' })
  } finally {
    close(studio)
  }
})

test('taking a plan tells its lead once, with no bubble', async ({ hq: { page, app } }) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  try {
    const { panel, store } = await openTasks(app, page, studio, {
      goals: [goal('draw', { title: 'Draw every day', lead: 'jasper' })],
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
          milestones: [{ title: 'Buy paper' }, { title: 'First ten pages' }],
        },
      ],
    })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    await button('Suggestions').click()
    await button('Accept proposal').click()
    const prompts = () => studio.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params)
    await expect.poll(() => prompts().length).toBe(1)
    expect(prompts()[0]).toMatchObject({
      display_kind: 'hidden',
      text: 'I took your plan for “Draw every day”: 2 milestones are on it now. Start your own tasks under it now, then tell me where it stands in one line (goals_update with stands). (Goal id draw)',
    })
    const { goals } = await store()
    expect(goals[0].chat).toMatchObject({ profile: 'jasper', session_id: prompts()[0].session_id })
    await button('Tasks').click()
    await button('Goals').click()
    await panel.getByRole('button', { name: /Draw every day/ }).click()
    const chat = panel.getByRole('region', { name: 'Goal chat with Jasper' })
    studio.complete('jasper', 'Paper is ordered.', String(prompts()[0].session_id))
    await expect(chat).toContainText('Paper is ordered.')
    await expect(chat).not.toContainText('I took your plan')
  } finally {
    close(studio)
  }
})

test('a task takes any status, copies its title, opens links in its notes and watches its Bot', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  try {
    const { remote, panel, store, item } = await openTasks(app, page, studio, {
      tasks: [
        task('proof', 'Check the proof', {
          who: 'together',
          bot: 'jasper',
          chat: { profile: 'jasper', session_id: 'jasper-main' },
          notes:
            'Use **thick** paper. [Samples](https://example.com/paper)\n\n- one\n- two\n- three\n- four\n- five\n\n```\nfold twice\n```\nSee /home/me/notes/brief.md',
        }),
      ],
    })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    const read = async () => (await store()).tasks.find((t) => t.id === 'proof')!
    await button('Inbox').click()
    const row = panel.locator('[data-task="proof"]')
    await row.click({ button: 'right' })
    await item(/^Status/).click()
    await expect(remote.getByRole('menuitemradio')).toHaveText([
      'To Do',
      'Working',
      'Ready for You',
      'Needs You',
      'Done',
    ])
    await remote.screenshot({ path: info.outputPath('status.png'), scale: 'css' })
    await remote.getByRole('menuitemradio', { name: 'Needs You' }).click()
    await expect.poll(async () => (await read()).status).toBe('needs_you')
    await expect(row).toContainText('Needs you')
    await row.click({ button: 'right' })
    await expect(item('Watch Browser')).toBeVisible()
    await remote.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        document.body.dataset.copied = text
      }
    })
    await item('Copy Title').click()
    await expect(remote.locator('body')).toHaveAttribute('data-copied', 'Check the proof')

    await row.click()
    await panel.getByRole('combobox', { name: 'Status', exact: true }).selectOption({ label: 'Working' })
    await button('Save task').click()
    await expect.poll(async () => (await read()).status).toBe('working')
    await row.click()
    const notes = panel.locator('.task-note-page')
    await expect(notes.locator('strong')).toHaveText('thick')
    await expect(notes.getByRole('link', { name: 'Samples' })).toBeVisible()
    await notes.scrollIntoViewIfNeeded()
    await remote.screenshot({ path: info.outputPath('notes.png'), scale: 'css' })
    await button('Show All the Notes').click()
    await notes.getByText('five').scrollIntoViewIfNeeded()
    await expect(notes.getByText('five')).toBeInViewport()
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (url) => {
        process.env.HQ_OPENED = url
      }
    })
    await notes.getByRole('link', { name: 'Samples' }).click()
    await expect.poll(() => app.evaluate(() => process.env.HQ_OPENED)).toBe('https://example.com/paper')
    // A button in the notes is not the form's, and a path opens from the task's own chat.
    await panel.getByRole('textbox', { name: 'Task title' }).fill('Check the last proof')
    await notes.getByRole('button', { name: 'Copy' }).click()
    await expect(remote.locator('body')).toHaveAttribute('data-copied', 'fold twice')
    await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Check the last proof')
    expect((await read()).title).toBe('Check the proof')
    await notes.getByRole('link', { name: 'brief.md' }).click()
    const viewer = remote.getByRole('dialog', { name: /brief\.md/ })
    await expect(viewer).toBeVisible()
    await remote.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    // The words themselves start writing, and one click still saves.
    await notes.getByText('five').click()
    const box = panel.getByRole('textbox', { name: 'Notes' })
    await expect(box).toBeFocused()
    await box.fill('Use *thin* paper.')
    await button('Save task').click()
    await expect.poll(async () => (await read()).notes).toBe('Use *thin* paper.')

    await row.click()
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
      await app.browserWindow(remote)
    ).evaluate((win, event) => win.webContents.send('hq:event', event), event)
    const ask = panel.locator('.task-browser-ask')
    await expect(ask).toContainText('Jasper needs you in its browser')
    await expect(ask).toContainText('Enter the code from your phone')
    await remote.screenshot({ path: info.outputPath('browser.png'), scale: 'css' })
    const opened = app.waitForEvent('window')
    await ask.getByRole('button', { name: 'Watch Browser' }).click()
    await expect((await opened).getByRole('dialog', { name: 'Watch Jasper’s browser' })).toBeVisible()
  } finally {
    close(studio)
  }
})

test('Ask for an Update on a Task Page reaches the Bot with no bubble', async ({ hq: { page, app } }) => {
  const studio = new Fixture()
  studio.groupReply = () => ''
  // The fixture Bot answers by repeating the request, which would show its words. Give it words of its own.
  const complete = studio.complete.bind(studio)
  studio.complete = (profile, _text, sid) => complete(profile, 'The page is current.', sid)
  try {
    const { remote, panel } = await openTasks(app, page, studio, {
      tasks: [
        task('proof', 'Check the proof', {
          who: 'together',
          bot: 'jasper',
          chat: { profile: 'jasper', session_id: 'jasper-main' },
        }),
      ],
      pages: { proof: '<!doctype html><html><head></head><body><h1>Check the proof</h1></body></html>' },
    })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    await button('Inbox').click()
    await panel.locator('[data-task="proof"]').click()
    await panel.getByText('Task page and deliverables', { exact: true }).click()
    await button('Ask for an Update').click()
    await expect(remote.getByText('Asked for an update')).toBeVisible()
    const prompts = () => studio.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params)
    await expect.poll(() => prompts().length).toBe(1)
    expect(prompts()[0]).toMatchObject({
      display_kind: 'hidden',
      session_id: 'jasper-main',
      text: "Bring this task's Task Page up to date: check where it stands, then update it with tasks_update (page, steps, made, status). (Task id proof)",
    })
    await expect(panel.getByRole('region', { name: 'Task chat with Jasper' })).toContainText('The page is current.')
    await expect(remote.locator('.message.user').filter({ hasText: 'Bring this task' })).toHaveCount(0)
  } finally {
    close(studio)
  }
})
