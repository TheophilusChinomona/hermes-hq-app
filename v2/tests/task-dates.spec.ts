import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { hasTasks } from './support/tasks'

test.use({ withAgent: true, withTasks: true })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')
async function open(page: Page) {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...prefs, timezone: 'America/Chicago' }))
  })
  await page.reload()
  await jasper(page)
  await page.evaluate(() => window.hq.call('taskCreate', {
    profile: 'default', fields: { title: 'Print the labels', due: '2027-03-10T14:00:00-06:00', alert: 30 },
  }))
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).press('Enter')
  await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
  const panel = page.getByRole('main', { name: 'Tasks', exact: true })
  await panel.getByRole('button', { name: /^Upcoming/ }).first().click()
  await panel.getByRole('button', { name: /^Open Print the labels/ }).first().click()
  return {
    day: panel.getByLabel('Due date', { exact: true }),
    time: panel.getByLabel('Due time', { exact: true }),
    alert: panel.getByRole('combobox', { name: 'Reminder', exact: true }),
  }
}

test('typing a due date keeps its time and reminder at every keystroke', async ({ hq: { page } }) => {
  const { day, time, alert } = await open(page)
  await expect(day).toHaveValue('2027-03-10')
  await day.focus()
  // The zero alone leaves the month unfinished.
  for (const key of '04') {
    await page.keyboard.type(key)
    await expect(time).toHaveValue('14:00')
    await expect(alert).toHaveValue('30')
  }
  await expect(day).toHaveValue('2027-04-10')
  await page.keyboard.press('ArrowRight')
  for (const key of '2028') await page.keyboard.type(key, { delay: 60 })
  await expect(day).toHaveValue('2028-04-10')
  await day.blur()
  await expect(day).toHaveValue('2028-04-10')
  await expect(time).toHaveValue('14:00')
  await expect(alert).toHaveValue('30')
})

test('an unfinished date returns to the saved one, and clearing it still clears the schedule', async ({ hq: { page } }) => {
  const { day, time, alert } = await open(page)
  await day.focus()
  await page.keyboard.press('Backspace')
  await expect(time).toHaveValue('14:00')
  await day.blur()
  await expect(day).toHaveValue('2027-03-10')
  await expect(alert).toHaveValue('30')
  await day.fill('')
  await expect(time).toBeDisabled()
  await expect(alert).toHaveValue('0')
  await day.blur()
  await expect(day).toHaveValue('')
})
