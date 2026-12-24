import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })

test('pause, resume and edit the goal from the chat', async ({ hq: { page, server } }) => {
  server.goal = true
  await jasper(page)
  await page.locator('.activity-pill').click()
  await page.locator('.activity-row[data-kind=goal]').click()
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  await pause.click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'session.control').map((c) => c.params.action)).toEqual(['goal.pause'])
  server.send('jasper', 'jasper-main', 'session.control.update', {})
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit goal' }).click()
  await page.getByLabel('Goal text').fill('Review the short collection')
  await page.getByRole('button', { name: 'Save goal' }).click()
  await expect.poll(() => server.calls.findLast((c) => c.method === 'session.control')?.params.args).toMatchObject({
    text: 'Review the short collection', expected_title: 'Review the collection',
  })
})
