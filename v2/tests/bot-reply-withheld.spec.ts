import { test, expect, jasper } from './support/fixture'
import { linkedHistory } from './support/linked-history'

// A turn another Bot started: the gateway hands the final answer to that Bot and
// stores the turn's last row as a silent marker with `bot_reply_withheld`.
// The live frames follow the public canonical contract; the withheld flag and the
// completion text are assumptions, as no such turn has been captured.
const ask = 'Message from 🤖 Herald (@herald): Please confirm the fictional seed order.'
const answer = 'Herald, the fictional seed order is confirmed: twelve packets on Friday.'
const incoming = {
  content: ask, text: ask, display_kind: 'internal_notification', platform_message_id: 'bot:0f1e2d3c',
  display_metadata: { gateway_input_owner: 'fictional-owner' },
}

type Hq = Parameters<Parameters<typeof test>[2]>[0]['hq']

async function watchAlerts({ app, page }: Hq) {
  await app.evaluate(({ Notification }) => {
    globalThis.savedAlerts = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () { globalThis.savedAlerts.push(this) }
    Notification.prototype.close = function () { this.emit('close') }
  })
  await jasper(page)
  await page.evaluate(() => { document.hasFocus = () => true })
  return () => app.evaluate(() => globalThis.savedAlerts.map((n) => n.body))
}

async function covered({ page, resize }: Hq) {
  await resize(680, 750)
  await page.locator('.place-bar [data-place="bots"]').click()
  await expect(page.locator('.drawer-backdrop')).toBeVisible()
  return page.locator('#bot-list .bot-button[data-profile="jasper"]')
}

function turn({ server }: Hq, run = 'fictional-bot-turn') {
  const send = (type: string, payload: Record<string, unknown>) =>
    server.send('jasper', 'jasper-main', type, payload, run)
  const history = server.threads.get('jasper-main')!
  const user = history.length + 1
  return {
    user,
    final: user + 1,
    send,
    stream(words = answer) {
      send('message.start', { turn_id: 'fictional-turn' })
      send('message.delta', { text: words.slice(0, 30), turn_id: 'fictional-turn', segment: 0, offset: 0 })
      send('message.delta', { text: words.slice(30), turn_id: 'fictional-turn', segment: 0, offset: 30 })
    },
    store(final: Record<string, unknown>, prompt: Record<string, unknown> = incoming) {
      history.push(
        { row_id: user, role: 'user', timestamp: Date.now() / 1000, ...prompt },
        { row_id: user + 1, role: 'assistant', timestamp: Date.now() / 1000, ...final },
      )
    },
    complete(text: string, { finalID = true } = {}) {
      send('message.complete', {
        text, content: text, status: 'complete',
        persisted_turn: {
          submission_id: 'bot:0f1e2d3c', row_ids: [user, user + 1], user_row_id: user, user_row_ids: [user], complete: finalID,
          ...(finalID && { final_assistant_row_id: user + 1 }),
        },
      })
    },
  }
}

// The two extra fields are opaque to the app; their value types are unknown.
const withheld = {
  text: '[SILENT]', content: '[SILENT]',
  display_metadata: { bot_reply_withheld: true, silence_admission_id: 'fictional-bot-turn',
    settled_silence_turn: 'fictional-turn', reasoning_tokens: 'opaque' },
}

for (const finalID of [true, false]) {
  test(`a withheld reply leaves the open chat once it ends${finalID ? '' : ' without a final row ID'}`, async ({ hq }) => {
    const alerts = await watchAlerts(hq)
    const t = turn(hq)
    t.stream()
    await expect(hq.page.getByText(answer)).toBeVisible()
    t.store(withheld)
    t.complete(answer, { finalID })
    await expect(hq.page.getByText(answer)).toHaveCount(0)
    await expect(hq.page.getByText('All set for Friday.').last()).toBeVisible()
    expect(await alerts()).toEqual([])
    // Restart of the renderer: the stored history agrees.
    await hq.page.reload()
    await jasper(hq.page).catch(() => {})
    await expect(hq.page.getByText('All set for Friday.').last()).toBeVisible()
    await expect(hq.page.getByText(answer)).toHaveCount(0)
  })
}

test('a withheld reply in a covered chat raises no alert, unread dot or preview', async ({ hq }) => {
  const alerts = await watchAlerts(hq)
  const bot = await covered(hq)
  const t = turn(hq)
  t.stream()
  await expect(hq.page.locator('.chat .transcript').getByText(answer)).toBeAttached()
  t.store(withheld)
  t.complete(answer)
  await expect(hq.page.getByText(answer)).toHaveCount(0)
  await hq.page.waitForTimeout(500)
  await expect(bot).not.toContainText(answer)
  await expect(bot).not.toContainText('Unread activity')
  expect(await alerts()).toEqual([])
})

test('a reply written to the Bot that asked folds as soon as the turn ends', async ({ hq }) => {
  await watchAlerts(hq)
  const t = turn(hq)
  t.stream()
  t.store({ text: answer })
  t.complete(answer)
  await expect(hq.page.locator('.chat .activity-group')).toHaveCount(1)
  await expect(hq.page.locator('.chat .activity-group')).not.toHaveAttribute('open', '')
  await expect(hq.page.locator('.chat .assistant .bubble').filter({ hasText: answer })).not.toBeVisible()
})

test("a reply to the person after another Bot's result stays", async ({ hq }) => {
  await watchAlerts(hq)
  const report = 'Your fictional seeds arrive on Friday.'
  const t = turn(hq)
  t.stream(report)
  t.store({ text: report }, {
    display_kind: 'process_complete',
    text: '[IMPORTANT: Background process proc_sample finished (exit code 0).\nCommand: python /tmp/dm_delivery.py --run-delivery --target herald\nOutput:\n{"status":"settled","reply":"Twelve fictional packets."}\n]',
  })
  t.complete(report)
  const shown = hq.page.locator('.chat .assistant .bubble').filter({ hasText: report })
  await expect(shown).toBeVisible()
  await hq.page.waitForTimeout(1500)
  await expect(shown).toBeVisible()
})

test('a message the person sends during a Bot turn stays, with the reply written into that turn', async ({ hq }) => {
  await watchAlerts(hq)
  const t = turn(hq)
  t.stream()
  await hq.page.locator('#composer').fill('And the fictional watering cans?')
  await hq.page.locator('#composer').press('Enter')
  await expect(hq.page.getByText('And the fictional watering cans?').first()).toBeVisible()
  t.store(withheld)
  t.complete(answer)
  await expect(hq.page.getByText('And the fictional watering cans?').first()).toBeVisible()
  await hq.page.waitForTimeout(500)
  await expect(hq.page.getByText('And the fictional watering cans?').first()).toBeVisible()
})

test("the person's own turn stays", async ({ hq }) => {
  await watchAlerts(hq)
  await hq.page.locator('#composer').fill('When do the fictional seeds arrive?')
  await hq.page.locator('#composer').press('Enter')
  const reply = hq.page.locator('.chat .assistant .bubble').filter({ hasText: 'Received When do the fictional seeds arrive?' })
  await expect(reply).toBeVisible()
  await hq.page.waitForTimeout(1000)
  await expect(reply).toBeVisible()
})

// Every text the transcript and Bot list ever held, so a one-frame flash counts.
const watch = (page: Hq['page'], words: string) => page.evaluate(words => {
  const seen = () => { if (document.body.textContent?.includes(words)) document.body.dataset.flashed = 'yes' }
  new MutationObserver(seen).observe(document.body, { subtree: true, childList: true, characterData: true })
}, words)
const flashed = (page: Hq['page']) => page.evaluate(() => document.body.dataset.flashed)

test('a withheld answer that arrives only in the completion is never painted or saved', async ({ hq }) => {
  const alerts = await watchAlerts(hq)
  await watch(hq.page, answer)
  const t = turn(hq)
  t.send('message.start', { turn_id: 'fictional-turn' })
  t.store(withheld)
  t.complete(answer)
  await hq.page.waitForTimeout(1200)
  expect(await flashed(hq.page)).toBeUndefined()
  expect(await alerts()).toEqual([])
  await hq.page.reload()
  await expect(hq.page.getByText('All set for Friday.').last()).toBeVisible()
  await expect(hq.page.getByText(answer)).toHaveCount(0)
})

test('an unreadable delivered reply waits behind Try again', async ({ hq }) => {
  const alerts = await watchAlerts(hq)
  await watch(hq.page, answer)
  const report = 'The fictional seeds arrive on Friday.'
  const server = hq.server
  const reply = server.answer.bind(server)
  let broken = true
  server.answer = (profile, method, params) => {
    if (broken && method === 'session.transcript') throw Error('Fictional read failure')
    return reply(profile, method, params)
  }
  const t = turn(hq)
  t.store({ text: report }, { ...incoming, platform_message_id: 'bot:fictional-cron' })
  t.complete(report)
  const note = hq.page.locator('.chat .reply-check')
  await expect(note).toContainText('Couldn’t check this reply.', { timeout: 10000 })
  await expect(hq.page.getByText(report)).toHaveCount(0)
  expect(await alerts()).toEqual([])
  broken = false
  await note.getByRole('button', { name: 'Try again' }).click()
  await expect(note).toHaveCount(0)
  await expect(hq.page.locator('.chat .transcript').getByText(report)).toBeAttached()
})

test('a linked chat holds an unreadable delivered reply behind Try again', async ({ hq }) => {
  const report = 'The fictional watering cans are packed.'
  const linked = await linkedHistory(hq, [{ role: 'assistant', row_id: 1, text: 'Ready.', content: 'Ready.' }])
  try {
    const { studio, chat } = linked
    await expect(chat.locator('#linked-composer')).toBeEnabled()
    await expect(chat.getByText('Ready.')).toBeVisible()
    const reply = studio.answer.bind(studio)
    let broken = true
    studio.answer = (profile, method, params) => {
      if (broken && method === 'session.transcript') throw Error('Fictional read failure')
      return reply(profile, method, params)
    }
    studio.threads.get('jasper-main')!.push(...([
      { row_id: 2, ...incoming }, { row_id: 3, role: 'assistant', content: report, text: report },
    ] as never[]))
    const send = (type: string, payload: Record<string, unknown>) => studio.send('jasper', 'jasper-main', type, payload, 'fictional-linked-run')
    send('message.start', { turn_id: 'fictional-turn' })
    send('message.complete', { text: report, content: report, status: 'complete',
      persisted_turn: { submission_id: 'bot:0f1e2d3c', user_row_id: 2, final_assistant_row_id: 3 } })
    const note = chat.locator('.reply-check')
    await expect(note).toContainText('Couldn’t check this reply.', { timeout: 10000 })
    await expect(chat.getByText(report)).toHaveCount(0)
    broken = false
    await note.getByRole('button', { name: 'Try again' }).click()
    await expect(note).toHaveCount(0)
    await expect(chat.getByText(report)).toBeAttached()
  } finally { linked.close() }
})
