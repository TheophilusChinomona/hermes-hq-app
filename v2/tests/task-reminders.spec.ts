import { expect, jasper, test } from './support/fixture'
import { hasTasks, taskAction } from './support/tasks'
import type { TaskFields } from '../src/shared/tasks'
import type { Notification } from 'electron'

declare global {
  var taskAlerts: Notification[]
  var closedTasks: number[]
}

test.use({ withAgent: true, withTasks: hasTasks })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

test('local task deadlines fire once, respect previews and withdraw on edits and completion', async ({
  hq: { app, page },
}) => {
  await app.evaluate(({ Notification }) => {
    globalThis.taskAlerts = []
    globalThis.closedTasks = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      globalThis.taskAlerts.push(this)
    }
    Notification.prototype.close = function () {
      globalThis.closedTasks.push(globalThis.taskAlerts.indexOf(this))
      this.emit('close')
    }
  })
  await jasper(page)
  const alerts = () => app.evaluate(() => globalThis.taskAlerts.map((n) => [n.title, n.body]))
  const closed = () => app.evaluate(() => globalThis.closedTasks)
  const refresh = () =>
    page.evaluate(() => {
      for (let i = 0; i < 4; i++) window.dispatchEvent(new Event('hq.tasks.changed'))
    })
  const title = 'Private sample collection'
  let task = await page.evaluate(
    (title) =>
      window.hq.call('taskCreate', {
        profile: 'default',
        fields: { title, who: 'me', due: new Date(Date.now() - 5000).toISOString() },
      }),
    title,
  )
  const edit = async (fields: TaskFields) => {
    task = await page.evaluate((request) => window.hq.call('taskUpdate', request), {
      profile: 'default',
      id: task.id,
      rev: task.rev,
      fields,
    })
    await refresh()
  }
  await refresh()
  const generic = ['Task reminder', 'Open Tasks to review your deadline.']
  await expect.poll(alerts).toEqual([generic])
  const receipts = () => page.evaluate(() => localStorage.getItem('hq.tasks.delivered') || '')
  await expect.poll(receipts).toContain(task.id)
  expect(await receipts()).not.toContain(title)
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await refresh()
  await edit({ due: new Date(Date.now() + 3500).toISOString() })
  await expect.poll(closed).toEqual([0])
  expect(await alerts()).toEqual([generic])
  // No refresh event at the new deadline. The timer must wake the poller.
  await expect.poll(alerts, { timeout: 12000 }).toEqual([generic, generic])
  await edit({ status: 'done' })
  await expect.poll(closed).toEqual([0, 1])
  await edit({ status: 'open' })
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...p, showBody: true }))
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await edit({ due: new Date(Date.now() - 1000).toISOString() })
  await expect.poll(alerts).toEqual([generic, generic, ['Task reminder', title]])
  await edit({ due: null })
  await expect.poll(closed).toEqual([0, 1, 2])
  expect(await receipts()).not.toContain(title)
})

test('turning Tasks off withdraws active reminders, blocks edits and restores the same list across Bots', async ({
  hq: { app, page },
}) => {
  test.slow()
  await app.evaluate(({ Notification }) => {
    globalThis.taskAlerts = []
    globalThis.closedTasks = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      globalThis.taskAlerts.push(this)
    }
    Notification.prototype.close = function () {
      globalThis.closedTasks.push(globalThis.taskAlerts.indexOf(this))
      this.emit('close')
    }
  })
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep these notes')
  const created = await page.evaluate(async () => {
    const task = await window.hq.call('taskCreate', {
      profile: 'default',
      fields: {
        title: 'Collect the paper mockups',
        who: 'me',
        due: new Date(Date.now() - 4000).toISOString(),
      },
    })
    window.dispatchEvent(new Event('hq.tasks.changed'))
    return task
  })
  await expect.poll(() => app.evaluate(() => globalThis.taskAlerts.length)).toBe(1)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .press('Enter')
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .press('Enter')
  const tasks = page.getByRole('main', { name: 'Tasks', exact: true })
  const settings = tasks.getByRole('button', { name: 'Task settings', exact: true })
  const enable = tasks.getByRole('checkbox', { name: 'Enable Tasks' })
  const save = tasks.getByRole('button', { name: 'Save settings' })
  await taskAction(page, 'Task settings')
  await expect(enable).toBeChecked()
  await enable.press('Space')
  await save.press('Enter')
  const off = tasks.getByRole('heading', { name: 'Tasks is turned off in HQ' })
  await expect(off).toBeVisible({ timeout: 15000 })
  await expect.poll(() => app.evaluate(() => globalThis.closedTasks)).toEqual([0])
  const read = () => page.evaluate(() => window.hq.call('tasks', { profile: 'jasper' }))
  const reminders = () =>
    page.evaluate(() => window.hq.call('taskReminders', { profile: 'atlas', previews: true }))
  expect((await read()).enabled).toBe(false)
  expect(await reminders()).toEqual([])
  await expect(
    page.evaluate(
      (task) =>
        window.hq.call('taskUpdate', {
          profile: 'atlas',
          id: task.id,
          rev: task.rev,
          fields: { title: 'Do not save' },
        }),
      created,
    ),
  ).rejects.toThrow(/Turn on Tasks|disabled/)
  await settings.press('Enter')
  await expect(enable).toBeEnabled()
  await expect(enable).not.toBeChecked()
  await enable.press('Space')
  await expect(enable).toBeChecked()
  await expect(save).toBeEnabled()
  await save.press('Enter')
  await expect(off).toBeHidden()
  await expect(save).toBeHidden({ timeout: 15000 })
  const list = await read()
  expect(list.enabled).not.toBe(false)
  expect(list.tasks.find((t) => t.id === created.id)).toMatchObject({
    title: created.title,
    due: created.due,
    rev: created.rev,
  })
  expect(await reminders()).toContainEqual(
    expect.objectContaining({ id: created.id, title: created.title, due: created.due }),
  )
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep these notes')
})
