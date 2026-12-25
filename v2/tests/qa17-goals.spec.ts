import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { localSource } from '../electron/connection'
import { expect, jasper, test } from './support/fixture'
import { answerTasks, hasTasks, taskAction } from './support/tasks'

test.use({ withAgent: true, withTasks: true })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

// Use only the disposable add-on and store. No gateway turn or model call.
function fixtureStore(dir: string, script: string) {
  const home = join(dir, '.hermes')
  return execFileSync(
    localSource()!.python,
    [
      '-I',
      '-c',
      `
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import tasks, goals, ideas
class FixtureStore(tasks.Store):
    def _schedule_title_work(self):
        pass
store = FixtureStore(Path(sys.argv[2]) / 'tasks.db')
${script}
`,
      join(home, 'plugins', 'hermes-hq-push'),
      join(home, 'plugin-data', 'hermes-hq-push'),
    ],
    { timeout: 10000, encoding: 'utf8',env:{...process.env,HOME:dir,HERMES_HOME:home,HERMES_DISABLE_LAZY_INSTALLS:'1'} },
  ).trim()
}

function planning(dir: string) {
  fixtureStore(
    dir,
    `
goal = store.create_goal({'title':'Bind a sample book', 'lead':'jasper', 'helpers':['atlas', 'retired'],
    'review':{'day':6, 'time':'08:05'}, 'milestones':[{'id':'paper', 'title':'Paper stock'}]})
goals.update(store, 'jasper', goal['id'], stands={'text':'The proof is ready.', 'next':'Pick the stock.'})
goals.offer(store, 'jasper', 'jasper-main', 'checkin', {'goal':goal['id'],
    'summary':'Three papers arrived. Choose a finish this week.',
    'tasks':[{'title':'Compare paper samples','who':'me','milestone':'paper'}]})
store.put_settings({'ideas': True})
ideas.suggest(store, [{'title':'Order fabric swatches','who':'together','help':'Compare the catalog'},
    {'title':'Request a new shelf'}], 'jasper', bots=['jasper'])
`,
  )
}

async function openTasks(page: Page) {
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More' })
    .press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .press('Enter')
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  const action = (name: string) => panel.getByRole('button', { name, exact: true })
  const read = () => page.evaluate(() => window.hq.call('tasks', { profile: 'atlas' }))
  return { panel, action, read }
}

test('new goals preview a due day and preserve manual dates, existing titles and task-like words', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  const { panel, action, read } = await openTasks(page)
  await action('Goals').click()
  await action('New goal').click()
  await resize(520, 500)
  const title = panel.getByLabel('Goal title', { exact: true })
  const day = panel.getByLabel('Goal due date')
  const words = 'Compare Friday proofs #1 by 2027-03-14'
  await title.fill(words)
  await action('Keep as typed').press('Enter')
  await expect(title).toHaveValue(words)
  await expect(day).toHaveValue('')
  await day.fill('2027-03-16')
  await title.fill(words + '.')
  await expect(action('Use details')).toHaveCount(0)
  await day.clear()
  await expect(action('Use details')).toHaveCount(0)
  await title.fill(words)
  await expect(panel.locator('.task-preview')).toContainText('Compare Friday proofs #1')
  await page.screenshot({ path: info.outputPath('new-goal.png'), scale: 'css' })
  await action('Use details').press('Enter')
  await expect(day).toHaveValue('2027-03-14')
  await expect(title).toHaveValue('Compare Friday proofs #1')
  await action('Save goal').press('Enter')
  await panel.getByRole('button', { name: /Compare Friday proofs #1/ }).click()
  await expect(day).toHaveValue('2027-03-14')
  await title.fill('Review on Thursday')
  await expect(action('Use details')).toHaveCount(0)
  expect((await read()).goals![0]).toMatchObject({ title: 'Compare Friday proofs #1', due: '2027-03-14' })
})

test('review a check-in, repair the goal team and finish the proposed task without starting Bot work', async ({
  hq: { dir, page, resize, server },
}, info) => {
  test.slow()
  planning(dir)
  await jasper(page)
  await resize(1440, 900)
  const { panel, action, read } = await openTasks(page)
  await action('Suggestions').click()
  const idea = panel.locator('.row').filter({ hasText: 'Order fabric swatches' })
  await expect(idea.getByRole('button', { name: 'Add and start' })).toBeEnabled()
  await idea.getByRole('button', { name: 'Add task' }).press('Enter')
  await expect(idea).toHaveCount(0)
  await action('Dismiss').click()
  await expect(panel).toContainText('No new suggestions.')
  const before = await read()
  expect(before.tasks.find((t) => t.title === 'Order fabric swatches')).toMatchObject({
    who: 'together',
    bot: 'jasper',
    prep: false,
    status: 'open',
  })
  expect(before.tasks.some((t) => ['Request a new shelf', 'Compare paper samples'].includes(t.title))).toBe(
    false,
  )
  const goal = before.goals![0]
  await expect(panel).toContainText('Bind a sample book · Check-in')
  await expect(panel).toContainText('Three papers arrived. Choose a finish this week.')
  await expect(panel).toContainText('Compare paper samples')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await action('Accept proposal').scrollIntoViewIfNeeded()
  await expect(page.locator('.toast')).toBeHidden()
  await page.screenshot({ path: info.outputPath('check-in-light.png'), scale: 'css' })
  await action('Accept proposal').press('Enter')
  await expect(action('Undo accepted proposal')).toBeEnabled()
  const accepted = await read()
  const contributions = accepted.tasks.filter((t) => t.goal === goal.id)
  expect(contributions).toHaveLength(1)
  expect(contributions[0]).toMatchObject({ title: 'Compare paper samples', milestone: 'paper' })
  await action('Tasks').press('Enter')
  await panel.getByRole('button', { name: /^Task views,/ }).press('Enter')
  await page.getByRole('menuitem', { name: /^Goals/ }).press('Enter')
  const book = panel.getByRole('button', { name: /^Bind a sample book/ })
  await book.press('Enter')
  const check = (name: string) => panel.getByRole('checkbox', { name, exact: true })
  await expect(check('retired (Unavailable)')).toBeChecked()
  await check('retired (Unavailable)').press('Space')
  await panel.getByLabel('Lead Bot').selectOption('atlas')
  await expect(check('Jasper')).toBeChecked()
  await expect(panel.getByLabel('Review day')).toHaveValue('6')
  await expect(panel.getByLabel('Review time on gateway')).toHaveValue('08:05')
  await panel.getByLabel('Review day').selectOption('0')
  await panel.getByLabel('Review time on gateway').fill('00:05')
  await expect(action('Complete Compare paper samples')).toBeDisabled()
  await action('Save goal').press('Enter')
  await book.click()
  await expect(panel.getByLabel('Lead Bot')).toHaveValue('atlas')
  await expect(check('Jasper')).toBeChecked()
  await expect(check('retired (Unavailable)')).toHaveCount(0)
  await expect(panel).toContainText('The proof is ready.')
  await expect(panel).toContainText('Next · Pick the stock.')
  const saved = (await read()).goals![0]
  expect(saved).toMatchObject({ id: goal.id, helpers: ['jasper'], review: { day: 0, time: '00:05' } })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await action('Complete Compare paper samples').scrollIntoViewIfNeeded()
  await expect(page.locator('.toast')).toBeHidden()
  expect(await panel.locator('.work-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.screenshot({ path: info.outputPath('goal-dark.png'), scale: 'css' })
  await action('Complete Compare paper samples').press('Enter')
  await expect(action('Reopen Compare paper samples')).toBeEnabled()
  await check('Complete milestone Paper stock').check()
  await panel.getByLabel('Goal status').selectOption('achieved')
  await action('Save goal').click()
  // Achieved goals wait folded under their own heading.
  await action('Show Achieved').click()
  await expect(book).toContainText(/Achieved \w+ \d+/)
  await book.click()
  await expect(panel).toContainText('1 of 1 milestone')
  const done = await read()
  expect(done.goals![0]).toMatchObject({
    id: goal.id,
    status: 'achieved',
    milestones: [{ id: 'paper', done: true }],
  })
  expect(done.tasks.find((t) => t.id === contributions[0].id)?.status).toBe('done')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('turning Goals off keeps list offers and task deliverables available until the goal is restored', async ({
  hq: { dir, page, server },
}) => {
  test.slow()
  planning(dir)
  fixtureStore(
    dir,
    `
goal = store.list_goals()[0]
store.offer('jasper', 'jasper-main', 'Archives', [{'title':'File the proofs'}], [])
task = store.create({'title':'Assemble the sample box', 'who':'together', 'bot':'jasper',
    'goal':goal['id'], 'milestone':'paper'}, created_by='you', source={'kind':'app'})
store.update_bot(task['id'], 'jasper', page={'summary':'The box is ready.', 'next':'Choose a paper.',
    'blocks':[{'title':'Options', 'numbers':[{'label':'Sheets', 'value':8, 'note':'per box'}],
        'table':{'columns':['Stock','Finish'], 'rows':[['Cotton','Matte']]}}]})
store.attach(task['id'], kind='file', name='box.txt', data=b'Fictional paper weights')
`,
  )
  await jasper(page)
  const { panel, action, read } = await openTasks(page)
  const before = await read()
  const goal = before.goals![0]
  const offers = before.offers!
  const task = before.tasks.find((t) => t.goal === goal.id)!
  const toggleGoals = async () => {
    await taskAction(page, 'Task settings')
    await panel.getByRole('checkbox', { name: 'Enable Goals' }).press('Space')
    await action('Save settings').press('Enter')
    await expect(action('Save settings')).toBeHidden()
  }
  await toggleGoals()
  await expect(action('Goals')).toHaveCount(0)
  await action('Suggestions').click()
  await expect(panel).toContainText('File the proofs')
  await expect(panel).not.toContainText('Compare paper samples')
  await expect(action('Accept proposal')).toHaveCount(1)
  await action('Tasks').click()
  const open = async () => {
    await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill(task.title)
    await panel.getByRole('button', { name: 'Open ' + task.title }).click()
    await expect(panel.getByLabel('Task title', { exact: true })).toHaveValue(task.title)
  }
  const goalField = panel.getByRole('combobox', { name: 'Goal', exact: true })
  const milestone = panel.getByRole('combobox', { name: 'Milestone', exact: true })
  await open()
  await expect(goalField).toHaveCount(0)
  await expect(milestone).toHaveCount(0)
  await panel.getByText('Task page and deliverables').press('Enter')
  await expect(panel.getByRole('table')).toContainText('Cotton')
  await expect(panel).toContainText('Next · Choose a paper.')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text
        },
      },
    })
  })
  await action('Copy result').press('Enter')
  const copied = await page.locator('body').getAttribute('data-copied')
  expect(copied).toContain('Sheets 8 per box')
  expect(copied).toContain('Cotton\tMatte')
  expect(copied).toContain('box.txt')
  expect(copied).not.toContain('task-files/')
  await action('Preview').press('Enter')
  await expect(page.getByRole('dialog', { name: 'box.txt' })).toContainText('Fictional paper weights')
  await page.keyboard.press('Escape')
  await action('Remove box.txt').click()
  await action('Remove attachment').click()
  await expect(panel.getByRole('region', { name: 'box.txt' })).toHaveCount(0)
  await action('Cancel').click()
  await toggleGoals()
  await open()
  await expect(goalField).toHaveValue(goal.id)
  await expect(milestone).toHaveValue('paper')
  const restored = await read()
  expect(restored.offers).toEqual(offers)
  expect(restored.tasks.find((t) => t.id === task.id)).toMatchObject({
    goal: goal.id,
    milestone: 'paper',
    page: task.page,
    made: [],
  })
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('an open check-in cannot create tasks after Goals is turned off on another client', async ({
  hq: { app, dir, page },
}) => {
  await answerTasks(app, dir)
  planning(dir)
  await jasper(page)
  const { panel, action, read } = await openTasks(page)
  await action('Suggestions').click()
  await expect(action('Accept proposal')).toBeEnabled()
  const before = await read()
  await page.evaluate(
    (settings) =>
      window.hq.call('taskChange', {
        profile: 'atlas',
        change: { kind: 'preferences', before: settings, fields: { goals: false } },
      }),
    before.settings!,
  )
  await action('Accept proposal').press('Enter')
  await expect(panel.getByRole('alert')).toContainText('Goals is turned off')
  const hidden = await read()
  expect(hidden.offers).toEqual([])
  // The same stale request through IPC must be rejected even without the
  // renderer check. A disabled proposal must never create a task or receipt.
  for (const action of ['accept', 'decline', 'undo'] as const) {
    await expect(
      page.evaluate(
        ({ id, action }) =>
          window.hq.call('taskChange', {
            profile: 'jasper',
            change: { kind: 'offer', id, action },
          }),
        { id: before.offers![0].id, action },
      ),
    ).rejects.toThrow(/Enable Goals/)
  }
  const after = await read()
  expect(after.tasks).toEqual(before.tasks)
  expect(after.rev).toEqual(hidden.rev)
  expect(after.offers).toEqual(hidden.offers)
  const restored = await page.evaluate(
    (settings) =>
      window.hq.call('taskChange', {
        profile: 'atlas',
        change: { kind: 'preferences', before: settings, fields: { goals: true } },
      }),
    after.settings!,
  )
  expect(restored.offers).toEqual(before.offers)
  expect(restored.goals).toEqual(before.goals)
})

declare global {
  var qa17Alerts: string[]
}

test('Tasks restores the same goal, suggestions, steps and capture settings without replaying withdrawn reminders', async ({
  hq: { dir, page, app, server },
}) => {
  test.slow()
  planning(dir)
  await app.evaluate(({ Notification }) => {
    globalThis.qa17Alerts = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      globalThis.qa17Alerts.push('show')
    }
    Notification.prototype.close = function () {
      globalThis.qa17Alerts.push('close')
      this.emit('close')
    }
  })
  const events = () => app.evaluate(() => globalThis.qa17Alerts)
  const capture = () =>
    fixtureStore(
      dir,
      `
note = tasks.context_for(store=store, profile='default', platform='desktop', user_message='I need paper.')
print('ask' if tasks.OFFER_RULE in (note or '') else 'auto' if note else 'off')
`,
    )
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep the comparison notes')
  const { panel, read, action } = await openTasks(page)
  const goal = (await read()).goals![0]
  const createDue = (title: string) =>
    page.evaluate(
      async ({ title, goal }) => {
        const task = await window.hq.call('taskCreate', {
          profile: 'jasper',
          fields: {
            title,
            who: 'together',
            bot: 'atlas',
            section: 'design',
            goal,
            milestone: 'paper',
            steps: [{ id: 'box', title: 'Prepare box', who: 'me', done: true }],
            due: new Date(Date.now() - 3000).toISOString(),
          },
        })
        window.dispatchEvent(new Event('hq.tasks.changed'))
        return task
      },
      { title, goal: goal.id },
    )
  const first = await createDue('Bring the paper samples')
  await expect.poll(events).toEqual(['show'])
  const before = await read()
  expect(capture()).toBe('ask')
  const settings = action('Task settings')
  const enabled = panel.getByRole('checkbox', { name: 'Enable Tasks' })
  const mode = panel.getByLabel('Capture from chat')
  const save = action('Save settings')
  await taskAction(page, 'Task settings')
  await mode.selectOption('auto')
  await enabled.press('Space')
  await save.press('Enter')
  await expect(panel.getByRole('heading', { name: 'Tasks is turned off in HQ' })).toBeVisible()
  await expect.poll(events).toEqual(['show', 'close'])
  expect(capture()).toBe('off')
  expect((await read()).settings).toMatchObject({ enabled: false, capture: 'auto' })
  await expect(
    page.evaluate(
      (id) =>
        window.hq.call('taskChange', {
          profile: 'default',
          change: { kind: 'offer', id, action: 'accept' },
        }),
      before.offers![0].id,
    ),
  ).rejects.toThrow(/Turn on Tasks|disabled/)
  await settings.press('Enter')
  await expect(mode).toHaveValue('auto')
  await expect(enabled).toBeEnabled()
  await expect(enabled).not.toBeChecked()
  await enabled.press('Space')
  await expect(enabled).toBeChecked()
  await expect(save).toBeEnabled()
  await save.press('Enter')
  await expect(save).toBeHidden()
  expect(capture()).toBe('auto')
  const restored = await read()
  for (const key of ['tasks', 'sections', 'goals', 'ideas', 'offers'] as const)
    expect(restored[key]).toEqual(before[key])

  // A fresh deadline confirms the reminder poller has resumed. The old
  // deadline is still inside the catch-up window, but must stay withdrawn.
  const second = await createDue('Check the sample box')
  const receipts = () => page.evaluate(() => JSON.parse(localStorage.getItem('hq.tasks.delivered') || '[]'))
  await expect.poll(receipts).toContainEqual([second.id, Date.parse(second.due!)])
  expect(await receipts()).toContainEqual([first.id, Date.parse(first.due!), true])
  expect(await events()).toEqual(['show', 'close', 'show'])
  await taskAction(page, 'Task settings')
  await mode.selectOption('off')
  await save.press('Enter')
  await expect(save).toBeHidden()
  expect(capture()).toBe('off')
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep the comparison notes')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('step promotion creates one correctly assigned task and duplicate, history and deletion stay independent', async ({
  hq: { dir, page, resize },
}) => {
  test.slow()
  fixtureStore(dir, `
store.create({'title':'Check finished paper','bot':'jasper','who':'together','section':'design',
              'steps':[{'title':'Read the paper','id':'first','who':'me','done':True},
                       {'title':'Check paper stock','id':'second','who':'bot','done':False}]},
             created_by='you', source={'kind':'app'})
`)
  await jasper(page)
  await resize(1040,780)
  const {panel,action,read}=await openTasks(page)
  const query=panel.getByRole('searchbox',{name:'Search all tasks'})
  const open=(name:string)=>panel.getByRole('button',{name:'Open '+name})
  const find=(name:string)=>read().then(list=>list.tasks.find(t=>t.title===name))
  const parent='Check finished paper'
  await query.fill('paper')
  await open(parent).click()
  const title=panel.getByLabel('Task title',{exact:true})
  await title.fill('Another title')
  await expect(action('Promote')).toBeDisabled()
  await title.fill(parent)
  await action('Promote').press('Enter')
  await expect(title).not.toHaveValue(parent)
  await query.fill('paper')
  await expect(open('Check paper stock')).toHaveCount(1)
  const original=await find(parent)
  expect(original?.steps).toMatchObject([{title:'Read the paper',done:true}])
  expect(await find('Check paper stock')).toMatchObject({who:'bot',bot:'jasper',section:original!.section})
  await open(parent).click()
  await panel.getByText('Task history',{exact:true}).press('Enter')
  await expect(panel.getByText('Created',{exact:true})).toBeVisible()
  await action('Duplicate task').click()
  const copy='Copy of '+parent
  await expect(title).toHaveValue(copy)
  await expect(panel.getByLabel('Read the paper · Me')).not.toBeChecked()
  await action('Add task').press('Enter')
  await expect(title).toHaveValue('')
  await query.fill('paper')
  await expect(open(copy)).toHaveCount(1)
  const result=await find(copy)
  expect(result?.steps?.[0]).toMatchObject({title:'Read the paper',done:false})
  expect(result?.steps?.[0].id).not.toBe(original!.steps![0].id)
  await resize(520,500)
  await open(copy).click()
  await action('Delete task').press('Enter')
  await action('Keep task').press('Enter')
  expect(await find(copy)).toBeDefined()
  await action('Delete task').click()
  await action('Confirm deletion').click()
  await expect(action('Confirm deletion')).toHaveCount(0)
  expect(await find(copy)).toBeUndefined()
  expect(await find(parent)).toMatchObject({id:original!.id,rev:original!.rev})
  expect(await find('Check paper stock')).toBeDefined()
})

test('task preparation and quiet hours persist separately from individual task permission', async ({
  hq: { page, dir, server },
})=>{
  test.slow()
  fixtureStore(dir, `
store.create({'title':'Stage the print samples','bot':'jasper','who':'together'},
             created_by='you', source={'kind':'app'})
`)
  await jasper(page)
  const {panel,action,read}=await openTasks(page)
  const count=server.calls.length
  await taskAction(page, 'Task settings')
  const field=(name:string)=>panel.getByLabel(name,{exact:true})
  await panel.getByRole('combobox',{ name:'Capture from chat' }).selectOption('off')
  await field('Quiet hours start').fill('21:35')
  await field('Quiet hours end').fill('07:10')
  await field('Preparation runs per day').fill('101')
  await field('Preparation interval in hours').fill('5')
  await action('Save settings').press('Enter')
  await expect(field('Preparation runs per day')).toBeVisible()
  await field('Preparation runs per day').fill('3')
  await action('Save settings').press('Enter')
  await expect(action('Save settings')).toHaveCount(0)
  const settings={quiet_start:'21:35',quiet_end:'07:10',capture:'off',prep_per_day:3,prep_every_hours:5}
  expect((await read()).settings).toMatchObject(settings)
  const toggles=['Allow Bot preparation','Stop Bot preparation']
  for(const name of toggles) {
    await panel.getByRole('searchbox',{name:'Search all tasks'}).fill('Stage the print samples')
    await panel.getByRole('button',{name:/^Open Stage the print samples/}).click()
    // A refresh can disable the button between the enabled check and focus.
    // Keep Enter out of the title field and activate the toggle only once.
    const toggle=action(name)
    await expect.poll(async()=>{
      await toggle.focus()
      return toggle.evaluate(button=>button.matches(':enabled:focus'))
    }).toBe(true)
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveCount(0)
    const list=await read()
    expect(list.settings).toMatchObject(settings)
    expect(list.tasks.find(t=>t.title==='Stage the print samples')?.prep).toBe(name===toggles[0])
  }
  // The task row regains focus before the settings button finishes refreshing.
  // Sending Enter to a disabled button would reopen that row.
  await action('Task actions').press('Enter')
  const reopen = page.getByRole('menuitem', { name: 'Task settings' })
  await expect(reopen).toBeEnabled()
  await reopen.focus()
  await expect(reopen).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(field('Quiet hours start')).toHaveValue('21:35')
  await expect(field('Preparation runs per day')).toHaveValue('3')
  expect(server.calls.slice(count).map(c=>c.method)).not.toContain('prompt.submit')
})

test('the first 200 of 201 selected tasks update as one reviewed batch, leaving the final item untouched',async({
  hq:{dir,page},
})=>{
  test.slow()
  fixtureStore(dir, `
for n in range(201):
    store.create({'title':'Proof folder %03d' % n,'priority':2},created_by='you',source={'kind':'app'})
`)
  await jasper(page)
  const {panel,action,read}=await openTasks(page)
  await panel.getByRole('searchbox',{name:'Search all tasks'}).fill('Proof folder')
  const tasks=async()=>(await read()).tasks.filter(t=>t.title.startsWith('Proof folder'))
  const before=await tasks()
  expect(before).toHaveLength(201)
  await taskAction(page, 'Select tasks')
  await action('Select first 200').click()
  await expect(panel).toContainText('200 selected')
  await panel.getByLabel('Bulk action').selectOption('priority')
  await panel.getByLabel('New priority').selectOption('1')
  await action('Apply').press('Enter')
  await expect(panel.getByLabel('Bulk action')).toHaveCount(0)
  const after=await tasks()
  expect(after).toHaveLength(201)
  expect(after.filter(t=>t.priority===1)).toHaveLength(200)
  const last=after.find(t=>t.priority===2)!
  expect(last).toEqual(before.find(t=>t.id===last.id))
})

test('the installed add-on honors capture choice, daily limits and the exact end of quiet hours',async({
  hq:{dir,page,server}
})=>{
  test.slow()
  await jasper(page)
  const {panel,action}=await openTasks(page)
  const preferences=async (mode:string) => {
    await taskAction(page, 'Task settings')
    const field=(name:string)=>panel.getByLabel(name,{exact:true})
    await panel.getByRole('combobox',{name:'Capture from chat'}).selectOption(mode)
    await field('Quiet hours start').fill('21:32')
    await field('Quiet hours end').fill('07:15')
    await field('Preparation runs per day').fill('1')
    await action('Save settings').click()
    await expect(action('Save settings')).toHaveCount(0)
  }
  const context=(platform:string)=>fixtureStore(dir,'print(tasks.context_for(store=store, profile="example", platform="'+platform+'", user_message="I need to choose a cover."))')
  await preferences('off')
  expect(context('desktop')).toBe('None')
  await preferences('auto')
  expect(context('desktop')).toContain('add it to Tasks with tasks_add')
  expect(context('cron')).toBe('None')
  await preferences('ask')
  expect(context('desktop')).toContain('Just add it to my list')
  expect(fixtureStore(dir, `
import time, json
store.local_now=lambda:time.strptime('2027-03-10 07:14','%Y-%m-%d %H:%M')
task=store.create({'title':'Only the prepared task', 'who':'together','bot':'jasper','prep':True},
                  created_by='you',source={'kind':'app'})
blocked=store.next_prep('jasper')
store.local_now=lambda:time.strptime('2027-03-10 07:15','%Y-%m-%d %H:%M')
picked=store.next_prep('jasper')
limited=store.next_prep('jasper')
print(json.dumps(['quiet hours' in blocked.get('stop',''), picked.get('id')==task['id'],
                  'limit' in limited.get('stop','')]))
`)).toEqual('[true, true, true]')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toEqual([])
})

test('a personal task remembers its originating Bot for chat without assigning the task or losing the link on edit',async({
  hq:{dir,page,server},
})=>{
  test.slow()
  fixtureStore(dir, `
store.create({'title':'Check contrast on the cover','who':'me'},created_by='you',
             source={'kind':'chat','profile':'atlas','session_id':'atlas-main'})
`)
  await jasper(page)
  const {panel,action,read}=await openTasks(page)
  const title='Check contrast on the cover'
  const select=async()=>{
    await panel.getByRole('searchbox',{name:'Search all tasks'}).fill(title)
    await panel.getByRole('button',{name:'Open '+title}).click()
  }
  await select()
  await action('Ask Atlas').press('Enter')
  await expect(page.locator('#composer')).toHaveValue(/Check contrast on the cover/)
  const task=async()=>(await read()).tasks.find(t=>t.title===title)!
  const linked=await task()
  expect(linked.who).toBe('me')
  expect(linked.bot).toBeNull()
  expect(linked.chat?.profile).toBe('atlas')
  expect(linked.chat?.session_id).not.toBe('atlas-main')
  await openTasks(page)
  await select()
  await panel.getByLabel('Notes',{exact:true}).fill('Use the embossed version')
  await action('Save task').click()
  await expect(action('Save task')).toHaveCount(0)
  expect((await task()).chat).toEqual(linked.chat)
  await select()
  await action('Continue task chat').press('Enter')
  await expect(page.locator('#composer')).toHaveValue(/Check contrast on the cover/)
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toEqual([])
})

test('a v1 waiting goal receipt resolves its own proposal and supports undo in chat', async ({hq:{page,server,dir}}) => {
  planning(dir)
  const offer = await page.evaluate(async () => (await window.hq.call('tasks',{profile:'default'}))
    .offers?.find(o=>o.kind==='checkin'))
  expect(offer).toBeTruthy()
  server.threads.get('jasper-main')!.push({
    role:'tool',name:'goals_offer',row_id:881,tool_call_id:'plan',
    args:{title:'Unverified title'},text:JSON.stringify({offer:'waiting',id:offer!.id,kind:offer!.kind}),
  })
  await jasper(page)
  const card=page.locator('.result-card.goal')
  await expect(card).toContainText('Compare paper samples')
  await expect(card).not.toContainText('Unverified title')
  await card.getByRole('button',{name:'Accept proposal'}).click()
  await expect(card).toContainText('Accepted')
  await card.getByRole('button',{name:'Undo acceptance'}).click()
  await expect(card).toContainText('Undone')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('a move-only list card keeps acceptance, moving and undo separate', async ({hq:{page,server,dir}}) => {
  const offer=JSON.parse(fixtureStore(dir,`
import json
task = store.create({'title':'Choose paper stock'}, created_by='you', source={'kind':'app'})
print(json.dumps(store.offer('jasper','jasper-main','Proofs',[],[task['id']])))
`))
  server.threads.get('jasper-main')!.push({
    role:'tool',name:'tasks_offer',row_id:882,tool_call_id:'move-paper',args:{list:'Proofs'},
    text:JSON.stringify({offer}),
  })
  await jasper(page)
  const card=page.locator('.result-card.offer')
  const current=()=>page.evaluate(async () => (await window.hq.call('tasks',{profile:'default'}))
    .tasks.find(t=>t.title==='Choose paper stock')?.section)
  await expect(card).toContainText('Choose paper stock')
  await card.getByRole('button',{name:'Accept proposal'}).click()
  await expect(card).toContainText('Accepted')
  expect(await current()).toBeNull()
  await card.getByRole('button',{name:'Move existing tasks'}).click()
  await expect(card).toContainText('Tasks moved')
  expect(await current()).toBeTruthy()
  await card.getByRole('button',{name:'Undo acceptance'}).click()
  await expect(card).toContainText('Undone')
  expect(await current()).toBeNull()
})
