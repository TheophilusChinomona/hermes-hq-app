import { here } from './support/platform'
import { copyFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { localSource } from '../electron/connection'
import { expect, jasper, test } from './support/fixture'
import { addonTask, hasTasks, taskAction } from './support/tasks'

test.use({ withAgent: true, withTasks: 'documents' })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

async function tasks(page: Page) {
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  return page.getByRole('main', { name: 'Tasks', exact: true })
}
const saved = (page: Page, title: string) =>
  page.evaluate(
    async (title) =>
      (await window.hq.call('tasks', { profile: 'default' })).tasks.filter((t) => t.title === title),
    title,
  )
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name })
const radio = (page: Page, name: string) => page.getByRole('menuitemradio', { name, exact: true })

test('a right-click on a task sorts it out without opening it, and dates can be chosen or cleared', async ({
  hq: { page, dir },
}, info) => {
  test.slow()
  page.setDefaultTimeout(10000)
  await jasper(page)
  const panel = await tasks(page)
  await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill('Pick up the samples')
  const title = 'Pick up the samples'
  const row = panel.getByRole('button', { name: 'Open ' + title })
  await expect(row).toBeEnabled()
  const menu = async (...path: string[]) => {
    await expect(row).toBeEnabled()
    await row.click({ button: 'right' })
    for (const name of path) await item(page, new RegExp('^' + name)).click()
  }
  await menu()
  await page.screenshot({ path: info.outputPath('row-menu.png'), scale: 'css' })
  await item(page, /^Priority/).click()
  await radio(page, 'High').click()
  await expect.poll(async () => (await saved(page, title))[0].priority).toBe(1)

  await menu('Schedule', 'Choose Date…')
  const dialog = page.getByRole('dialog', { name: 'Due' })
  await dialog.getByLabel('Day').fill('2028-05-09')
  await dialog.getByRole('checkbox', { name: 'Time' }).check()
  await dialog.getByLabel('At', { exact: true }).fill('14:30')
  await expect(dialog.getByText(here('This Mac reminds you at that time.'))).toBeVisible()
  await page.screenshot({ path: info.outputPath('choose-date.png'), scale: 'css' })
  await dialog.getByRole('button', { name: 'Set date', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await saved(page, title))[0].due).toMatch(/^2028-05-09T14:30/)

  await panel.getByRole('button', { name: 'Schedule ' + title }).click()
  await item(page, 'No Date').click()
  await expect.poll(async () => (await saved(page, title))[0].due || null).toBe(null)

  await menu('Move To')
  await radio(page, 'Studio').click()
  await expect.poll(async () => (await saved(page, title))[0].section).toBe('studio')

  await menu('Duplicate')
  await expect.poll(async () => (await saved(page, title)).length).toBe(2)
  await expect(row).toHaveCount(2)
  await expect(row.last()).toBeEnabled()
  await row.last().press('Shift+F10')
  await item(page, 'Delete…').click()
  const confirm = page.getByRole('dialog', { name: 'Delete “' + title + '”?' })
  await confirm.getByRole('button', { name: 'Delete Task' }).click()
  await expect(confirm).toHaveCount(0)
  await expect.poll(async () => (await saved(page, title)).length).toBe(1)

  await menu('Move To', 'New List…')
  const list = page.getByRole('dialog', { name: 'New List' })
  await list.getByRole('textbox', { name: 'List name' }).fill('Errands')
  await list.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(list).toHaveCount(0)
  await expect(panel.getByText('Errands').first()).toBeVisible()
  const lists = await page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  expect(lists.tasks.find((t) => t.title === title)?.section).toBe(
    lists.sections?.find((s) => s.name === 'Errands')?.id,
  )

  // A refusal is explained in the question itself, and the second try works on the newest copy.
  await menu('Delete…')
  addonTask(join(dir, '.hermes'), (await saved(page, title))[0].id, { notes: 'Ask for the blue ones.' })
  await confirm.getByRole('button', { name: 'Delete Task' }).click()
  await expect(confirm.getByRole('alert')).toContainText('changed in HQ')
  await page.screenshot({ path: info.outputPath('delete-refused.png'), scale: 'css' })
  await confirm.getByRole('button', { name: 'Delete Task' }).click()
  await expect(confirm).toHaveCount(0)
  await expect.poll(async () => (await saved(page, title)).length).toBe(0)
})

test('a copy of a task its Bot prepares is prepared too', async ({ hq: { page } }) => {
  page.setDefaultTimeout(10000)
  await jasper(page)
  const panel = await tasks(page)
  const title = 'Price the $& frames'
  await page.evaluate(async (title) => {
    const task = await window.hq.call('taskCreate', {
      profile: 'default',
      fields: { title, who: 'together', bot: 'jasper' },
    })
    await window.hq.call('taskChange', {
      profile: 'default',
      change: { kind: 'prepare', task: { id: task.id, rev: task.rev }, enabled: true },
    })
  }, title)
  await taskAction(page, 'Refresh tasks')
  await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill('frames')
  await panel.getByRole('button', { name: 'Open ' + title }).click({ button: 'right' })
  await item(page, 'Duplicate').click()
  await expect(page.getByText('Duplicated “' + title + '”')).toBeVisible()
  expect((await saved(page, title)).map((t) => t.prep)).toEqual([true, true])
})

test('steps belong to every task and the chosen order is remembered', async ({ hq: { page } }, info) => {
  page.setDefaultTimeout(10000)
  await jasper(page)
  let panel = await tasks(page)
  const title = 'Print the review drawings'
  await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill(title)
  await panel.getByRole('button', { name: 'Open ' + title }).click()
  await panel.getByRole('button', { name: 'Add step' }).click()
  await panel.getByLabel('Step title', { exact: true }).fill('Check the margins')
  await expect(panel.getByLabel('Step owner', { exact: true })).toHaveCount(0)
  await panel.locator('.task-step').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('own-steps.png'), scale: 'css' })
  await panel.getByRole('button', { name: 'Save task' }).click()
  await expect
    .poll(async () => (await saved(page, title))[0].steps)
    .toMatchObject([{ title: 'Check the margins', who: 'me', done: false }])

  const sort = () => panel.getByRole('combobox', { name: 'Sort tasks' })
  await panel.getByRole('button', { name: 'Sort and filter tasks', exact: true }).click()
  await sort().selectOption('title')
  await expect(sort()).toHaveValue('title')
  await page.reload()
  await jasper(page)
  panel = await tasks(page)
  await expect(panel.getByText('Title', { exact: false }).first()).toBeVisible()
  await panel.getByRole('button', { name: 'Sort and filter tasks', exact: true }).click()
  await expect(sort()).toHaveValue('title')
  await sort().selectOption('priority')
  await expect(sort()).toHaveValue('priority')
  const stored = await page.evaluate(
    async () => (await window.hq.call('tasks', { profile: 'default' })).settings,
  )
  if (stored?.sort) expect(stored.sort).toBe('priority')
})

test('giving a task to a Bot asks it at once and its replies show on the task', async ({
  hq: { page, server },
}, info) => {
  test.slow()
  page.setDefaultTimeout(15000)
  await jasper(page)
  await page.locator('#composer').fill('Keep my main notes')
  const panel = await tasks(page)
  const title = 'Pick up the samples'
  await panel.getByRole('searchbox', { name: 'Search all tasks' }).fill(title)
  await panel.getByRole('button', { name: 'Open ' + title }).click({ button: 'right' })
  await item(page, /^Assign/).click()
  await item(page, /^By Itself/).click()
  await radio(page, 'Jasper').click()
  const talk = panel.getByRole('region', { name: 'Task chat with Jasper' })
  const sent = () => server.calls.filter((c) => c.method === 'prompt.submit')
  await expect.poll(() => sent().length).toBe(1)
  expect(sent()[0].params.text).toMatch(/^Please start on this now\.\n\nAbout my task “Pick up the samples”/)
  await expect(talk.getByText('Jasper checked the drawing.')).toBeVisible()
  await expect(talk.getByText('New reply')).toBeVisible()
  const box = talk.getByRole('textbox', { name: 'Message Jasper about this task' })
  await box.fill('Take the small ones.')
  await page.screenshot({ path: info.outputPath('task-chat.png'), scale: 'css' })
  await box.press('Enter')
  await expect.poll(() => sent().length).toBe(2)
  expect(sent()[1].params.text).toBe('Take the small ones.')
  await expect(box).toHaveValue('')
  await expect(panel.getByLabel('Task title')).toHaveValue(title)
  await box.fill('Not sent yet')
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
  await panel.getByRole('button', { name: 'Open ' + title }).click()
  await expect(box).toHaveValue('Not sent yet')
  await talk.getByRole('button', { name: 'Continue task chat' }).click()
  await expect(page.locator('#composer')).toHaveValue('')
  await jasper(page)
  await expect(page.locator('#composer')).toHaveValue('Keep my main notes')
})

test('the Task Page keeps its design, runs nothing and follows the task', async ({
  hq: { page, dir, app },
}, info) => {
  const source = join(
    localSource()!.base,
    'plugins',
    'hermes-hq-push',
    'skills',
    'task-page',
    'template.html',
  )
  test.skip(!existsSync(source), 'Requires an add-on that draws Task Pages')
  test.slow()
  page.setDefaultTimeout(15000)
  const target = join(dir, '.hermes', 'plugins', 'hermes-hq-push', 'skills', 'task-page')
  await mkdir(target, { recursive: true })
  await copyFile(source, join(target, 'template.html'))
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url) => {
      opened.push(url)
    }
  })
  await jasper(page)
  const panel = await tasks(page)
  const title = 'Review the studio notes'
  const [task] = await saved(page, title)
  addonTask(join(dir, '.hermes'), task.id, {
    notes:
      'See [the samples](https://example.com/samples).\n\n<script>window.top.document.title="unsafe"</script>',
  })
  await taskAction(page, 'Refresh tasks')
  await panel.getByRole('button', { name: 'Open ' + title }).click()
  await panel.getByText('Task page and deliverables', { exact: true }).click()
  const element = panel.locator('iframe.task-page-frame')
  const frame = element.contentFrame()
  await expect(frame.getByRole('heading', { name: title })).toBeVisible()
  await expect(frame.getByText('Where it stands')).toBeVisible()
  await expect(frame.locator('time').first()).toContainText('Today')
  await expect(element).toHaveAttribute('sandbox', 'allow-same-origin')
  await expect(frame.locator('script, [onclick], a[href]')).toHaveCount(0)
  expect(await page.title()).not.toBe('unsafe')
  const clipped = () =>
    element.evaluate(
      (el: HTMLIFrameElement) => el.contentDocument!.documentElement.scrollHeight - el.clientHeight,
    )
  await expect.poll(clipped).toBeLessThanOrEqual(1)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    // The page's own words take the app's text colour, whatever theme is chosen.
    await expect
      .poll(() =>
        element
          .evaluate((el: HTMLIFrameElement) => {
            const probe = document.createElement('i')
            probe.style.color = 'var(--text)'
            el.before(probe)
            const wanted = getComputedStyle(probe).color
            probe.remove()
            return [getComputedStyle(el.contentDocument!.documentElement).color, wanted]
          })
          .then(([shown, wanted]) => (shown === wanted ? 'same' : shown + ' for ' + wanted)),
      )
      .toBe('same')
    await element.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('task-page-' + colorScheme + '.png'), scale: 'css' })
  }
  await frame.getByText('the samples').click()
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened))
    .toEqual(['https://example.com/samples'])
  await expect(panel.getByRole('button', { name: 'Ask for an Update' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: 'Save Task Page…' })).toBeVisible()
  addonTask(join(dir, '.hermes'), task.id, { note: 'Three sizes arrived.' })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(frame.getByText('Three sizes arrived.').first()).toBeVisible()
})

test('deleting a goal asks first and keeps its tasks', async ({ hq: { page, resize } }, info) => {
  page.setDefaultTimeout(10000)
  await jasper(page)
  const panel = await tasks(page)
  await resize(1140, 820)
  const read = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  await page.evaluate(async () => {
    const fields = {
      why: '',
      due: null,
      status: 'active' as const,
      milestones: [],
      measure: null,
      lead: null,
      helpers: [],
      review: null,
      adds: 'ask' as const,
      known_to_all: true,
    }
    for (const title of ['Open the studio', 'Print a zine'])
      await window.hq.call('taskChange', {
        profile: 'default',
        change: { kind: 'goal', fields: { ...fields, title } },
      })
    const list = await window.hq.call('tasks', { profile: 'default' })
    const task = list.tasks.find((t) => t.title === 'Pick up the samples')!
    await window.hq.call('taskUpdate', {
      profile: 'default',
      id: task.id,
      rev: task.rev,
      fields: { goal: list.goals!.find((g) => g.title === 'Open the studio')!.id },
    })
  })
  await page.reload()
  await jasper(page)
  await tasks(page)
  await panel.getByRole('button', { name: /^Goals/ }).click()
  const goal = (title: string) => panel.getByRole('button', { name: new RegExp('^' + title) })
  const confirm = (title: string) => page.getByRole('dialog', { name: 'Delete “' + title + '”?' })

  await goal('Open the studio').click()
  await panel.getByRole('button', { name: 'Delete Goal…' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('goal-details.png'), scale: 'css' })
  await panel.getByRole('button', { name: 'Delete Goal…' }).click()
  await expect(confirm('Open the studio')).toContainText('Its tasks stay on your list, with no goal.')
  await page.screenshot({ path: info.outputPath('delete-goal.png'), scale: 'css' })
  await confirm('Open the studio').getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm('Open the studio')).toHaveCount(0)
  expect((await read()).goals).toHaveLength(2)
  await panel.getByRole('button', { name: 'Delete Goal…' }).click()
  await confirm('Open the studio').getByRole('button', { name: 'Delete Goal', exact: true }).click()
  await expect(goal('Print a zine')).toBeVisible()
  await expect(goal('Open the studio')).toHaveCount(0)
  expect((await saved(page, 'Pick up the samples'))[0].goal || null).toBe(null)

  await goal('Print a zine').press('Shift+F10')
  await page.screenshot({ path: info.outputPath('goal-menu.png'), scale: 'css' })
  await item(page, 'Delete Goal…').click()
  await confirm('Print a zine').getByRole('button', { name: 'Delete Goal', exact: true }).click()
  await expect(confirm('Print a zine')).toHaveCount(0)
  await expect.poll(async () => (await read()).goals?.length).toBe(0)
  await expect(panel.getByText('Add a goal, then link tasks to its milestones.')).toBeVisible()
})
