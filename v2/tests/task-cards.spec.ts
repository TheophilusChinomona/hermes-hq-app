import { expect, test } from './support/fixture'
import { hasTasks } from './support/tasks'
import type { HQTask } from '../src/shared/tasks'

test.use({ withAgent: true, withTasks: hasTasks ? 'cards' : false })
test.skip(!hasTasks, 'Requires the local Hermes Tasks add-on')

test('a closure keeps the real offer open, completion can be undone and a stale card cannot edit a task', async ({
  hq: { page, server },
}) => {
  test.slow()
  const list = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  const latest = async (id: string) => (await list()).tasks.find((t) => t.id === id)!
  const rows = server.threads.get('jasper-main')!
  const tasks = (await list()).tasks.filter((t) => t.offer?.kind === 'done')
  expect(tasks).toHaveLength(4)
  const find = (title: string) => tasks.find((t) => t.title === title)!
  const a = find('Keep these sketches'),
    b = find('Complete this model'),
    c = find('Review changed rendering'),
    daily = find('Recurring paper check')
  for (const [i, t] of [a, b, c, daily].entries()) {
    rows.push({
      role: 'tool',
      row_id: 800 + i,
      name: 'tasks_update',
      tool_call_id: 'close-' + i,
      args: { id: t.id, offer_done: t.offer?.text },
      text: JSON.stringify(t),
    })
  }
  await page.getByTitle('Jasper', { exact: true }).click()
  const card = (t: HQTask) => page.getByRole('article', { name: 'Mark done?' }).filter({ hasText: t.title })
  const keep = card(a).getByRole('button', { name: 'Keep open' })
  await expect(keep).toBeEnabled()
  await keep.press('Enter')
  await expect(card(a).getByRole('status')).toHaveText('Kept open')
  const saved = await latest(a.id)
  expect(saved.status).toBe(a.status)
  expect(saved.offer?.kept).toBe(true)
  await card(b).getByRole('button', { name: 'Mark done' }).click()
  await expect(card(b).getByRole('status')).toHaveText('Done')
  expect((await latest(b.id)).status).toBe('done')
  await card(b).getByRole('button', { name: 'Undo completion' }).click()
  await expect(card(b).getByRole('status')).toHaveText('Kept open')
  expect((await latest(b.id)).status).toBe('open')
  await page.evaluate(
    ({ id, rev }) =>
      window.hq.call('taskUpdate', { profile: 'default', id, rev, fields: { title: 'Renamed in Tasks' } }),
    c,
  )
  await card(c).getByRole('button', { name: 'Mark done' }).click()
  await expect(card(c).getByRole('alert')).toContainText('The task changed')
  expect(await latest(c.id)).toMatchObject({ status: 'open', title: 'Renamed in Tasks' })
  await card(daily).getByRole('button', {name:'Mark done'}).click()
  await expect(card(daily).getByRole('status')).toHaveText('Completed. The next occurrence is open in Tasks.')
  await expect(card(daily).getByRole('button', {name:/Undo completion|Mark done/})).toHaveCount(0)
  await expect(card(daily).getByRole('alert')).toHaveCount(0)
  expect(await latest(daily.id)).toMatchObject({status:'open', repeat:'daily', due:expect.stringMatching(/^2026-03-08T09:15:/)})
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

test('proposal review binds the real Bot and session and never repeats an undone acceptance', async ({
  hq: { page, server },
}) => {
  test.slow()
  const list = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  const rows = server.threads.get('jasper-main')!
  const offers = (await list()).offers!
  expect(offers).toHaveLength(2)
  for (const [i, o] of offers.entries()) {
    rows.push({
      role: 'tool',
      row_id: 900 + i,
      name: 'tasks_offer',
      tool_call_id: 'list-' + i,
      args: { list: o.title },
      text: JSON.stringify({
        offer: { ...o, list: o.title, session_id: 'jasper-main', tasks: o.tasks.map((title) => ({ title })) },
      }),
    })
  }
  await page.getByTitle('Jasper', { exact: true }).click()
  const card = (title: string) =>
    page.getByRole('article', { name: 'Proposed list' }).filter({ hasText: title })
  const other = card('Other chat')
  await other.getByRole('button', { name: 'Accept proposal' }).click()
  await expect(other.getByRole('alert')).toContainText('The proposal changed')
  const owner = card('Archives')
  const accept = owner.getByRole('button', { name: 'Accept proposal' })
  await accept.press('Enter')
  await expect(owner.getByRole('status')).toHaveText('Accepted')
  const added = async () => (await list()).tasks.filter((t) => t.title === 'Review prototype notes')
  expect(await added()).toHaveLength(1)
  await owner.getByRole('button', { name: 'Undo acceptance' }).click()
  await expect(owner.getByRole('status')).toHaveText('Undone')
  await expect(accept).toHaveCount(0)
  expect(await added()).toHaveLength(0)
  expect((await list()).tasks.some((t) => t.title === 'Return the binder')).toBe(false)
})

test('an added task can be undone from its card, and Ask to Help sends its own message', async ({
  hq: { page, server },
}) => {
  test.slow()
  const list = () => page.evaluate(() => window.hq.call('tasks', { profile: 'default' }))
  const make = (title: string) => page.evaluate((title) =>
    window.hq.call('taskCreate', { profile: 'default', fields: { title, who: 'me' } }), title)
  const [paper, stale] = [await make('Order paper samples'), await make('Call the print shop')]
  const rows = server.threads.get('jasper-main')!
  for (const [i, t] of [paper, stale].entries())
    rows.push({ role: 'tool', row_id: 850 + i, name: 'tasks_add', tool_call_id: 'add-' + i, args: { title: t.title }, text: JSON.stringify({ task: t }) })
  await page.getByTitle('Jasper', { exact: true }).click()
  const card = (title: string) => page.locator('article.result-card.task').filter({ hasText: title })
  const composer = page.locator('#composer')
  await composer.fill('Keep this draft')

  await page.evaluate(({ id, rev }) =>
    window.hq.call('taskUpdate', { profile: 'default', id, rev, fields: { notes: 'Edited in Tasks' } }), stale)
  await card(stale.title).getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(card(stale.title).getByRole('alert')).toContainText('The task changed')
  expect((await list()).tasks.some((t) => t.id === stale.id)).toBe(true)

  await card(paper.title).getByRole('button', { name: 'Ask Jasper to Help' }).click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  expect(String(server.calls.find((c) => c.method === 'prompt.submit')!.params.text)).toContain('(Task id ' + paper.id + ')')
  await expect(page.getByText('Help me with “Order paper samples”', { exact: true }).first()).toBeVisible()
  await expect(card(paper.title).getByRole('button', { name: 'Ask Jasper to Help' })).toHaveCount(0)
  await expect(composer).toHaveValue('Keep this draft')

  const undo = card(paper.title).getByRole('button', { name: 'Undo', exact: true })
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(card(paper.title)).toContainText('Removed from Tasks')
  await expect(undo).toHaveCount(0)
  expect((await list()).tasks.some((t) => t.id === paper.id)).toBe(false)
})
