import { here } from './support/platform'
import { execFileSync } from 'node:child_process'
import { mkdir, realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localSource } from '../electron/connection'
import { expect, jasper, test } from './support/fixture'
import { hasTasks } from './support/tasks'
import { button, card, dialog, favorites, item, pinned, seed, sent, stored } from './support/favorites'

test.use({ withAgent: true })

test('G19 first use, cancel, remembered access, revocation and a moved Mac folder with the correct Bot', async ({
  hq: { app, page, dir, server },
}) => {
  const root = join(await realpath(dir), 'Paper')
  const next = join(await realpath(dir), 'Archive')
  await mkdir(root)
  await writeFile(join(root, 'Proof.md'), 'Sample for review')
  type Picks = typeof globalThis & { chosen?: string; prompts: { title?: string; defaultPath?: string }[] }
  await app.evaluate(({ dialog }) => {
    const state = globalThis as Picks
    state.prompts = []
    dialog.showOpenDialog = async (...args: unknown[]) => {
      const { title, defaultPath } = args.at(-1) as { title?: string; defaultPath?: string }
      state.prompts.push({ title, defaultPath })
      return { canceled: !state.chosen, filePaths: state.chosen ? [state.chosen] : [] }
    }
  })
  const pick = (folder: string) =>
    app.evaluate((_, path) => {
      ;(globalThis as Picks).chosen = path
    }, folder)
  const prompts = () => app.evaluate(() => (globalThis as Picks).prompts)
  await jasper(page)
  await page.locator('#composer').fill('Unsent book notes')
  await seed(page, [
    item('files-folder', 'Browse paper', { bot: 'atlas', folderPath: root, folderName: 'Paper' }),
    item('files-folder', 'Missing Bot', { bot: 'deleted', folderPath: root }),
  ])
  const browse = button(card(page, 'Browse paper'), 'Browse paper')
  const files = page.locator('.workspace-files')
  const proof = button(files, 'Proof.md')
  await expect(button(card(page, 'Missing Bot'), 'Missing Bot')).toBeDisabled()
  await browse.click()
  await expect.poll(prompts).toEqual([{ title: 'Choose a Favorites folder for @atlas', defaultPath: root }])
  await expect(favorites(page)).toBeVisible()
  await pick(root)
  await browse.click()
  await expect(proof).toBeVisible()
  await pinned(page)
  await pick('')
  await browse.click()
  await expect(proof).toBeVisible()
  expect(await prompts()).toHaveLength(2)
  await pinned(page)
  const edit = button(card(page, 'Browse paper'), 'Edit Browse paper')
  await edit.click()
  const editor = dialog(page, 'Edit Files Folder')
  await button(editor, 'Forget folder access').click()
  await expect(editor).toContainText('HQ will ask again')
  await button(editor, 'Cancel').click()
  await browse.click()
  await expect.poll(prompts).toHaveLength(3)
  await pick(root)
  await browse.click()
  await expect(proof).toBeVisible()
  await pinned(page)
  await rename(root, next)
  await pick(next)
  await browse.click()
  await expect(card(page, 'Browse paper')).toContainText('If it moved')
  await edit.click()
  await button(editor, 'Choose folder').click()
  await expect(editor.getByLabel(here('Folder on this Mac'))).toHaveValue(next)
  await button(editor, 'Save action').click()
  await expect.poll(async () => (await stored(page))[0].folderPath).toBe(next)
  expect(JSON.stringify(await stored(page))).not.toMatch(/grant|fingerprint|dev|inode/)
  await pick('')
  await browse.click()
  await expect(proof).toBeVisible()
  expect(await prompts()).toHaveLength(6)
  await page.locator('.place-bar').getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Unsent book notes')
  expect(sent(server)).toEqual([])
})

test.describe('Local Tasks Favorites', () => {
  test.use({ withTasks: true })
  test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

  test('G18 entry honors list ID and owner, notes, named and legacy views, missing lists and compact layouts', async ({
    hq: { page, server, resize },
  }, info) => {
    await jasper(page)
    await seed(page, [
      item('tasks', 'Design jobs', {
        size: 'large',
        taskView: 'list:design',
        taskViewName: 'Former name',
        flag: true,
      }),
      item('tasks', 'Deleted list', { taskView: 'list:deleted', taskViewName: 'Design' }),
      item('add-task', 'Assign', { taskView: 'list:design', bot: 'atlas' }),
      item('tasks', 'My tasks', { taskView: 'mine' }),
      item('tasks', 'Active tasks', { taskView: 'open' }),
    ])
    const design = card(page, 'Design jobs')
    const missing = card(page, 'Deleted list')
    const tasks = page.getByRole('main', { name: 'Tasks', exact: true })
    const data = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
    await expect(design).toContainText('Design · 2')
    await expect(design).toContainText('Two sizes of each finish.')
    await expect(design).not.toContainText('Confirm the delivery date')
    await expect(missing).toContainText('Design is unavailable')
    await expect(missing.getByRole('textbox')).toHaveCount(0)
    await expect(missing).not.toContainText('Print the review drawings')
    await design.getByLabel('Task title').fill('Review cover')
    await design.getByLabel('Assignee').selectOption('atlas')
    await button(design, 'Edit Design jobs').click()
    const editor = dialog(page, 'Edit Tasks')
    await expect(editor.getByLabel('Filter', { exact: true })).toHaveValue('list:design')
    await expect(editor.getByRole('option', { name: 'Design', exact: true })).toHaveCount(1)
    await editor.getByLabel('Show task notes').uncheck()
    await editor.getByLabel('Assign new tasks to').selectOption('jasper')
    await button(editor, 'Save action').click()
    await expect(design).not.toContainText('Two sizes of each finish.')
    await expect(design.getByLabel('Assignee')).toHaveValue('jasper')
    await expect(design.getByLabel('List', { exact: true })).toHaveValue('design')
    await design.getByLabel('Work together').check()
    await expect(design.getByLabel('Task title')).toHaveValue('Review cover')
    await button(design, 'Add task').click()
    await expect(design).toContainText('Review cover')
    expect((await data()).tasks.find((t) => t.title === 'Review cover')).toMatchObject({
      bot: 'jasper',
      who: 'together',
      section: 'design',
    })
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect
          .poll(() =>
            favorites(page).evaluate((el) =>
              [el, ...el.querySelectorAll('.qa-card,.qa-entry,.qa-assignment')].every(
                (item) => item.scrollWidth <= item.clientWidth + 1,
              ),
            ),
          )
          .toBe(true)
        await page.screenshot({
          path: info.outputPath('tasks-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
        })
      }
    }
    await button(card(page, 'Assign'), 'Assign').click()
    const add = dialog(page, 'Assign')
    await expect(add.getByLabel('Assignee')).toHaveValue('atlas')
    await expect(add.getByLabel('List', { exact: true })).toHaveValue('design')
    await add.getByLabel('Task title').fill('Choose ink')
    await add.getByLabel('Task title').press('Enter')
    await expect(add).toBeHidden()
    expect((await data()).tasks.filter((t) => t.title === 'Choose ink')).toMatchObject([
      { bot: 'atlas', who: 'bot', section: 'design' },
    ])
    await design.getByLabel('Task title').fill('Order ribbon')
    await button(design, 'Add task').click()
    const added = page.getByRole('status').filter({ hasText: 'Added “Order ribbon”' })
    await added.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Task removed' })).toBeVisible()
    expect((await data()).tasks.map((t) => t.title)).not.toContain('Order ribbon')
    await button(design, 'Open Tasks').click()
    await expect(tasks.locator('.work-header')).toContainText('Design')
    await expect(tasks).toContainText('Choose ink')
    await expect(tasks).not.toContainText('Confirm the delivery date')
    await pinned(page)
    await card(page, 'My tasks')
      .getByRole('button', { name: /^Open Tasks/ })
      .click()
    await expect(tasks.locator('.work-header')).toContainText('Assigned to me')
    await expect(tasks).toContainText('Pick up the samples')
    await expect(tasks).not.toContainText(/Review cover|Choose ink/)
    await pinned(page)
    await card(page, 'Active tasks')
      .getByRole('button', { name: /^Open Tasks/ })
      .click()
    await expect(tasks.locator('.work-header')).toContainText('Open tasks')
    await expect(tasks).toContainText('Confirm the delivery date')
    expect(sent(server)).toEqual([])
  })

  test('G18 a list deleted during entry cannot receive a task or broaden its view', async ({
    hq: { page, server },
  }) => {
    await jasper(page)
    await seed(page, [item('tasks', 'Design', { taskView: 'list:design', taskViewName: 'Design' })])
    const panel = card(page, 'Design')
    await panel.getByLabel('Task title').fill('Never broaden')
    await page.evaluate(async () => {
      const list = await window.hq.call('tasks', { profile: 'default' })
      await window.hq.call('taskChange', {
        profile: 'default',
        change: {
          kind: 'section',
          rev: list.rev,
          section: list.sections!.find((s) => s.id === 'design')!,
          remove: true,
        },
      })
    })
    await button(panel, 'Add task').click()
    await expect(panel).toContainText('Design is unavailable')
    await expect(panel).not.toContainText('Confirm the delivery date')
    const list = await page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
    expect(list.tasks.some((t) => t.title === 'Never broaden')).toBe(false)
    expect(sent(server)).toEqual([])
  })

  test('G27 active overdue goal separates pace and stall, resolves the next task, reviews its plan and refreshes in place', async ({
    hq: { page, dir, server, resize },
  }, info) => {
    const home = join(dir, '.hermes')
    const source = localSource()!
    const id = execFileSync(
      source.python,
      [
        '-I',
        '-c',
        `
import sys,time,datetime
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import tasks,goals
class FixtureStore(tasks.Store):
    def _schedule_title_work(self):
        pass
old=time.time()-24*86400
store=FixtureStore(Path(sys.argv[2])/'tasks.db', clock=lambda:old)
due=(datetime.date.today()-datetime.timedelta(days=5)).isoformat()
book=store.create_goal({'title':'Bind sample book','due':due,'lead':'jasper','why':'Approve the prototype'})
mark=store.create(dict(title='Select paper stock',goal=book['id'],due=due,who='together',bot='jasper'),created_by='you',source={'kind':'app'})
store.update_route(mark['id'],mark['rev'],{'status':'needs_you','status_note':'Waiting on paper samples'},by='you')
goals.offer(store,'jasper','jasper-main','plan',{'goal':book['id'],'milestones':[{'title':'Proof the binding'}]})
print(book['id'])
`,
        join(home, 'plugins', 'hermes-hq-push'),
        join(home, 'plugin-data', 'hermes-hq-push'),
      ],
      { encoding: 'utf8' },
    ).trim()
    await jasper(page)
    await seed(page, [
      item('goal', 'Binding plan', { size: 'wide', goalId: id }),
      item('goal', 'Compact plan', { size: undefined, goalId: id }),
      item('goal', 'Missing goal', { goalId: 'gone' }),
    ])
    const goal = card(page, 'Binding plan')
    await expect(goal).toContainText('Bind sample book')
    await expect(goal).toContainText('0 of 1 complete')
    await expect(goal).toContainText('5 days late')
    await expect(goal).toContainText('Nothing has moved in 24 days')
    await expect(goal).toContainText('Next task')
    await expect(goal).toContainText('Waiting on paper samples')
    await expect(goal).toContainText('Overdue')
    await expect(card(page, 'Missing goal')).toContainText('goal is unavailable')
    await expect(card(page, 'Compact plan')).toContainText('5 days late')
    await expect(card(page, 'Compact plan')).not.toContainText('Approve the prototype')
    await resize(520, 500)
    await expect.poll(() => goal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await page.screenshot({ path: info.outputPath('goal-compact.png'), scale: 'css' })
    await button(goal, 'Plan waiting for review').click()
    const tasks = page.getByRole('main', { name: 'Tasks', exact: true })
    await expect(tasks).toContainText('Proof the binding')
    await expect(button(tasks, 'Accept proposal')).toBeVisible()
    await pinned(page)
    await button(favorites(page), 'Refresh cards').click()
    await goal.getByLabel('Complete Select paper stock').click()
    await expect(goal).toContainText('1 of 1 complete')
    await expect(goal).not.toContainText(/Next task|Nothing has moved|Waiting on paper samples/)
    await expect(card(page, 'Compact plan')).toContainText('1 of 1 complete')
    await button(goal, 'Open Goals').click()
    await expect(tasks).toContainText('Bind sample book')
    const result = await page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
    expect(result.tasks.find((t) => t.title === 'Select paper stock')?.status).toBe('done')
    expect(result.offers?.some((o) => o.goal === id && o.state === 'new')).toBe(true)
    expect(sent(server)).toEqual([])
  })
})
