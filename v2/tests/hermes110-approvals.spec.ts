import { expect, test, jasper } from './support/fixture'

const sid = 'jasper-main'
const jobs = [
  { index: 1, name: 'Morning brief', summary: 'every day at 8am' },
  { index: 2, name: 'Water the plants', summary: 'every Friday' },
]
const schedule = {
  prompt_id: 'jobs',
  approval_kind: 'schedule',
  command: '<cronjob_manage> (create)',
  description: 'Two new jobs for the week.',
  choices: ['once', 'always', 'deny'],
  jobs,
}

test('a schedule request sends only the jobs left ticked', async ({ hq: { page, server } }) => {
  await jasper(page)
  server.send('jasper', sid, 'approval.request', schedule)
  const card = page.getByRole('group', { name: 'Hermes request' })
  await expect(card).toContainText('Schedule these jobs?')
  await expect(card).not.toContainText('cronjob_manage')
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  await card.getByRole('checkbox', { name: /Morning brief/ }).uncheck()
  await card.getByRole('checkbox', { name: /Water the plants/ }).uncheck()
  await expect(allow).toBeDisabled()
  await expect(card).toContainText('Select at least one job to allow')
  await card.getByRole('checkbox', { name: /Water the plants/ }).check()
  await allow.click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'approval.respond').length).toBe(1)
  expect(server.calls.find((c) => c.method === 'approval.respond')!.params).toMatchObject({ choice: 'once', include: [2] })
})

test('always allowing new jobs takes a second press', async ({ hq: { page, server } }) => {
  await jasper(page)
  server.send('jasper', sid, 'approval.request', schedule)
  const card = page.getByRole('group', { name: 'Hermes request' })
  await card.getByRole('button', { name: 'Always allow new jobs…' }).click()
  const confirm = card.getByRole('group', { name: 'Always allow new jobs?' })
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  expect(server.calls.some((c) => c.method === 'approval.respond')).toBe(false)
  await card.getByRole('button', { name: 'Always allow new jobs…' }).click()
  await confirm.getByRole('button', { name: 'Always allow' }).click()
  await expect.poll(() => server.calls.find((c) => c.method === 'approval.respond')?.params)
    .toMatchObject({ choice: 'always', include: [1, 2] })
})

test('a request HQ does not understand can only be denied', async ({ hq: { page, server } }) => {
  await jasper(page)
  server.send('jasper', sid, 'approval.request', {
    ...schedule, prompt_id: 'other', approval_kind: 'purchase', jobs: undefined, choices: ['once', 'deny'],
  })
  const card = page.getByRole('group', { name: 'Hermes request' })
  await expect(card).toContainText('HQ can’t show everything in this request')
  await expect(card.getByRole('button', { name: /^Allow/ })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Deny' })).toBeVisible()
})
