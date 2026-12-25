import { test, expect } from './support/fixture'
import type { Page } from '@playwright/test'

type Hq = Parameters<Parameters<typeof test>[2]>[0]['hq']

const ask = 'All files arrived'
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id, rev: 10, title: 'Sort the seed labels ' + id, who: 'together', bot: null, status: 'ready', due: null,
  steps: [], offer: { kind: 'done', by: 'jasper', text: ask, kept: false }, ...extra,
})
type Row = ReturnType<typeof task> & Record<string, unknown>

let serial = 0
const offered = (row: Row) => ({
  role: 'tool', row_id: 900 + ++serial, name: 'tasks_update', tool_call_id: 'offer-' + serial,
  args: { id: row.id, status: 'ready', offer_done: row.offer.text },
  text: JSON.stringify({ task: structuredClone(row) }),
})

// The window's Tasks reads and writes, served from a fictional list in main.
async function serve({ app }: Hq, tasks: Row[]) {
  await app.evaluate(({ ipcMain }, tasks) => {
    const handlers = (ipcMain as any)._invokeHandlers as Map<string, Function>
    const real = handlers.get('hq:call')!
    const fake: any = ((globalThis as any).fake = { reads: 0, updates: [], list: { rev: 1, tasks } })
    ipcMain.removeHandler('hq:call')
    ipcMain.handle('hq:call', (event, key, payload) => {
      if (key === 'tasks') { fake.reads++; return structuredClone(fake.list) }
      if (key === 'taskUpdate') {
        fake.updates.push(payload)
        const row = fake.list.tasks.find((t: any) => t.id === payload.id)
        if (!row || row.rev !== payload.rev) throw Error('Task changed in HQ.')
        row.rev++
        fake.list.rev++
        if (payload.fields.keep_open) row.offer.kept = true
        else { row.status = payload.fields.status; delete row.offer }
        return structuredClone(row)
      }
      return real(event, key, payload)
    })
  }, tasks)
}
const state = ({ app }: Hq) => app.evaluate(() => {
  const { reads, updates } = (globalThis as any).fake
  return { reads: reads as number, updates: updates as any[] }
})
// A change made elsewhere. `tell` delivers the existing task change event.
async function elsewhere({ app, page }: Hq, id: string, patch: Record<string, unknown> | null, tell = true) {
  await app.evaluate((_, [id, patch]) => {
    const list = (globalThis as any).fake.list
    const at = list.tasks.findIndex((t: any) => t.id === id)
    if (!patch) list.tasks.splice(at, 1)
    else Object.assign(list.tasks[at], patch, { rev: list.tasks[at].rev + 1 })
    list.rev++
  }, [id as string, patch] as const)
  if (tell) await page.evaluate(() => window.dispatchEvent(new Event('hq.tasks.changed')))
}
const done = { status: 'done', offer: undefined }

async function open(hq: Hq, tasks: Row[], rows: object[] = tasks.map(offered)) {
  hq.server.threads.get('jasper-main')!.push(...(rows as never[]))
  await serve(hq, tasks)
  await chat(hq.page)
}
const chat = (page: Page) => page.locator('.bot-button[data-profile="jasper"]').click()
const cards = (page: Page) => page.locator('.result-card.task')
const button = (page: Page, name: string) => cards(page).getByRole('button', { name, exact: true })
async function quietly(page: Page, words: string) {
  await expect(cards(page).getByRole('status')).toHaveText(words)
  await expect(button(page, 'Mark done')).toHaveCount(0)
  await expect(button(page, 'Keep open')).toHaveCount(0)
  await expect(cards(page).getByRole('alert')).toHaveCount(0)
  await expect(button(page, 'Open Tasks')).toBeEnabled()
}

// The owner's case: a second offer with other words, then completion in Tasks.
test('a task completed elsewhere shows Done when the chat opens and reopens', async ({ hq }) => {
  const row = task('t1')
  const card = offered(row)
  await open(hq, [{ ...row, rev: 12, status: 'done', offer: undefined as never }], [card])
  await quietly(hq.page, 'Done')
  await expect(button(hq.page, 'Undo completion')).toHaveCount(0)
  await hq.page.reload()
  await quietly(hq.page, 'Done')
  expect((await state(hq)).updates).toEqual([])
})

test('completion while the card is on screen turns it Done', async ({ hq }) => {
  await open(hq, [task('t1')])
  await expect(button(hq.page, 'Mark done')).toBeEnabled()
  await elsewhere(hq, 't1', done)
  await quietly(hq.page, 'Done')
  await elsewhere(hq, 't1', { status: 'open' })
  await expect(cards(hq.page).getByRole('status')).toHaveCount(0)
})

test("the gateway's task change event reaches the card", async ({ hq }) => {
  await open(hq, [task('t1')])
  await expect(button(hq.page, 'Mark done')).toBeEnabled()
  await elsewhere(hq, 't1', done, false)
  hq.server.send('jasper', 'jasper-main', 'tasks.changed', { rev: 2 })
  await quietly(hq.page, 'Done')
})

for (const press of ['Mark done', 'Keep open']) {
  test(`${press} on a stale card of a completed task answers Done without writing`, async ({ hq }) => {
    await open(hq, [task('t1')])
    await expect(button(hq.page, press)).toBeEnabled()
    await elsewhere(hq, 't1', done, false)
    await button(hq.page, press).click()
    await quietly(hq.page, 'Done')
    expect((await state(hq)).updates).toEqual([])
  })
}

test('a task kept open elsewhere says Kept open', async ({ hq }) => {
  await open(hq, [task('t1')])
  await elsewhere(hq, 't1', { offer: { kind: 'done', by: 'jasper', text: ask, kept: true } })
  await quietly(hq.page, 'Kept open')
})

test('a deleted task says so', async ({ hq }) => {
  await open(hq, [task('t1')])
  await expect(button(hq.page, 'Mark done')).toBeEnabled()
  await elsewhere(hq, 't1', null)
  await quietly(hq.page, 'This task is no longer in Tasks.')
})

test('a task completed and opened again is not called done', async ({ hq }) => {
  const row = task('t1')
  const card = offered(row)
  await open(hq, [{ ...row, rev: 12, status: 'open', offer: undefined as never }], [card])
  await button(hq.page, 'Mark done').click()
  await expect(cards(hq.page).getByRole('alert')).toHaveText('The task changed. Review it in Tasks.')
  await expect(cards(hq.page).getByRole('status')).toHaveCount(0)
  expect((await state(hq)).updates).toEqual([])
})

test('a task with its own chat can be answered from the Bot Chat offer', async ({ hq }) => {
  await open(hq, [task('t1', { chat: { profile: 'jasper', session_id: 'jasper-task-chat' } })])
  await button(hq.page, 'Mark done').click()
  await quietly_after_own(hq.page, 'Done')
  expect((await state(hq)).updates.map((u) => [u.id, u.rev, u.fields.status])).toEqual([['t1', 10, 'done']])
})

async function quietly_after_own(page: Page, words: string) {
  await expect(cards(page).getByRole('status')).toHaveText(words)
  await expect(cards(page).getByRole('alert')).toHaveCount(0)
}

for (const [name, patch] of [
  ["another Bot's offer", { offer: { kind: 'done', by: 'atlas', text: ask, kept: false } }],
  ["another Bot's task chat", { chat: { profile: 'atlas', session_id: 'atlas-task-chat' } }],
  ['another title', { title: 'Burn the seed labels' }],
  ['another Bot', { bot: 'atlas' }],
  ['another date', { due: '2027-01-05' }],
  ['another step', { steps: [{ id: 's', title: 'Sign it', who: 'me', done: false }] }],
] as const) {
  test(`an offer no longer matching (${name}) still needs a review`, async ({ hq }) => {
    await open(hq, [task('t1')])
    await expect(button(hq.page, 'Mark done')).toBeEnabled()
    await elsewhere(hq, 't1', patch)
    await button(hq.page, 'Mark done').click()
    await expect(cards(hq.page).getByRole('alert')).toHaveText('The task changed. Review it in Tasks.')
    expect((await state(hq)).updates).toEqual([])
  })
}

test('a newer revision with the same offer and content is completed at that revision', async ({ hq }) => {
  await open(hq, [task('t1')])
  await elsewhere(hq, 't1', { position: 4 })
  await button(hq.page, 'Mark done').click()
  await quietly_after_own(hq.page, 'Done')
  await expect(button(hq.page, 'Undo completion')).toBeEnabled()
  expect((await state(hq)).updates.map((u) => u.rev)).toEqual([11])
  // Reopened in Tasks afterwards: the card stops saying Done.
  await elsewhere(hq, 't1', { status: 'open' })
  await expect(cards(hq.page).getByRole('status')).toHaveCount(0)
})

const newer = { offer: { kind: 'done', by: 'jasper', text: 'Two late files arrived too', kept: false } }

test('a newer offer shows its words before anything can be confirmed', async ({ hq }) => {
  await open(hq, [task('t1')])
  await elsewhere(hq, 't1', newer)
  await expect(cards(hq.page)).toContainText('Two late files arrived too')
  await expect(cards(hq.page)).not.toContainText(ask)
  await expect(cards(hq.page)).toContainText('The request changed.')
  await button(hq.page, 'Mark done').click()
  await quietly_after_own(hq.page, 'Done')
  expect((await state(hq)).updates.map((u) => u.rev)).toEqual([11])
})

test('pressing before the newer words arrive only shows them', async ({ hq }) => {
  await open(hq, [task('t1')])
  await expect(button(hq.page, 'Mark done')).toBeEnabled()
  await elsewhere(hq, 't1', newer, false)
  await button(hq.page, 'Mark done').click()
  await expect(cards(hq.page)).toContainText('Two late files arrived too')
  await expect(cards(hq.page).getByRole('alert')).toHaveCount(0)
  expect((await state(hq)).updates).toEqual([])
  await button(hq.page, 'Mark done').click()
  await quietly_after_own(hq.page, 'Done')
})

test('only the newest offer of a task in a chat keeps its buttons', async ({ hq }) => {
  const first = task('t1')
  const second = { ...first, rev: 11, ...newer }
  await open(hq, [second], [offered(first), { role: 'user', row_id: 950, content: 'Anything else?' }, offered(second)])
  await expect(cards(hq.page)).toHaveCount(2)
  await expect(cards(hq.page).first()).toContainText('A newer request for this task is below.')
  await expect(cards(hq.page).first().getByRole('button', { name: 'Mark done' })).toHaveCount(0)
  await expect(cards(hq.page).last().getByRole('button', { name: 'Mark done' })).toBeEnabled()
})

test('twenty cards share one read, and a burst of changes is not one read per card', async ({ hq }) => {
  const rows = Array.from({ length: 20 }, (_, i) => task('t' + i))
  await open(hq, rows)
  await expect(cards(hq.page)).toHaveCount(20)
  await expect(button(hq.page, 'Mark done')).toHaveCount(20)
  await hq.page.waitForTimeout(500)
  const opened = (await state(hq)).reads
  await hq.page.evaluate(() => { for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('hq.tasks.changed')) })
  await hq.page.waitForTimeout(500)
  const burst = (await state(hq)).reads - opened
  console.log(JSON.stringify({ cards: 20, readsOnOpen: opened, readsForTenEvents: burst }))
  expect(opened).toBe(1)
  expect(burst).toBeLessThanOrEqual(2)
})

test('a disconnected chat reads nothing and claims nothing', async ({ hq }) => {
  const row = task('t1')
  await open(hq, [row])
  await expect(button(hq.page, 'Mark done')).toBeEnabled()
  const before = (await state(hq)).reads
  hq.server.offline = true
  for (const client of hq.server.gateway.clients) client.terminate()
  await expect(button(hq.page, 'Mark done')).toBeDisabled()
  await elsewhere(hq, 't1', done)
  await hq.page.waitForTimeout(500)
  await expect(cards(hq.page).getByRole('status')).toHaveCount(0)
  expect((await state(hq)).reads).toBe(before)
})

// A turn another Bot started: its words are withheld, the decision is the owner's.
const fromBot = {
  content: 'Message from 🤖 Herald (@herald): Please check the fictional labels.',
  display_kind: 'internal_notification', platform_message_id: 'bot:0f1e2d3c',
}
const silent = {
  role: 'assistant', content: '[SILENT]',
  display_metadata: { bot_reply_withheld: true, silence_admission_id: 'fictional-bot-turn',
    settled_silence_turn: 'fictional-turn' },
}

test('the offer of a withheld Bot-to-Bot turn stays in sight, its answer does not', async ({ hq }) => {
  const row = task('t1')
  const card = offered(row)
  const history = hq.server.threads.get('jasper-main')!
  const answer = 'Herald, the fictional labels are sorted.'
  await serve(hq, [row])
  await chat(hq.page)
  await expect(hq.page.locator('.chat-title')).toContainText('Jasper')
  const send = (type: string, payload: Record<string, unknown>) =>
    hq.server.send('jasper', 'jasper-main', type, payload, 'fictional-bot-turn')
  send('message.start', { turn_id: 'fictional-turn' })
  send('tool.start', { tool_id: card.tool_call_id, name: card.name, args: card.args })
  send('tool.complete', { tool_id: card.tool_call_id, name: card.name, args: card.args, result: card.text })
  send('message.delta', { text: answer, turn_id: 'fictional-turn', segment: 0, offset: 0 })
  await expect(hq.page.getByText(answer)).toBeVisible()
  history.push({ role: 'user', row_id: 880, ...fromBot } as never, card as never, { row_id: 990, ...silent } as never)
  send('message.complete', { text: answer, content: answer, status: 'complete',
    persisted_turn: { submission_id: 'bot:0f1e2d3c', row_ids: [880, card.row_id, 990], user_row_id: 880,
      user_row_ids: [880], complete: true, final_assistant_row_id: 990 } })
  await expect(button(hq.page, 'Mark done')).toBeVisible()
  await expect(hq.page.getByText(answer)).toHaveCount(0)
  await hq.page.reload()
  await expect(button(hq.page, 'Mark done')).toBeVisible()
  await expect(button(hq.page, 'Keep open')).toBeVisible()
  await expect(hq.page.getByText(answer)).toHaveCount(0)
  await expect(hq.page.locator('.chat .transcript').getByText('[SILENT]')).not.toBeVisible()
  // Still in sight once later turns settle the exchange.
  history.push({ role: 'user', row_id: 991, content: 'Thanks, noted.' } as never,
    { role: 'assistant', row_id: 992, content: 'You are welcome.' } as never)
  await hq.page.reload()
  await expect(hq.page.locator('.chat .transcript').getByText('You are welcome.')).toBeVisible()
  await expect(button(hq.page, 'Mark done')).toBeVisible()
  await expect(button(hq.page, 'Keep open')).toBeVisible()
})
