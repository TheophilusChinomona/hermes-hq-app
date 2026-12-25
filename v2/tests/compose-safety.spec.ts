import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, otherChats, test, type Session } from './support/fixture'

type Page = Session['page']
const sid = 'jasper-main'
const mailDraft = {
  role: 'tool',
  row_id: 772,
  name: 'draft_message',
  tool_call_id: 'review-note',
  args: { app: 'Mail', from: 'Studio', to: 'June', subject: 'Samples', body: 'Can we meet at the studio?' },
  text: '{"ok":true}',
}
const openJasper = (page: Page) => page.locator('.bot-button[data-profile="jasper"]').click()
async function type(page: Page, text: string) {
  await page.locator('#composer').fill(text)
  await page.locator('#composer').press('Enter')
}
const queue = (page: Page) => page.locator('.queue > div')
async function drop(page: Page, path: string) {
  const bounds = (await page.locator('main.chat').boundingBox())!
  const session = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await session.send('Input.dispatchDragEvent', {
      type,
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
      data: { items: [], files: [path], dragOperationsMask: 1 },
    })
  await session.detach()
}

test('an edited draft card keeps its words through a quit until it is sent', async ({ hq }, info) => {
  hq.server.threads.get(sid)!.push(mailDraft)
  await openJasper(hq.page)
  const card = (page: Page) => page.getByRole('article', { name: 'Mail draft' })
  const words = (page: Page) => card(page).getByRole('textbox', { name: 'Message' })
  await card(hq.page).getByRole('button', { name: 'Edit draft' }).click()
  await words(hq.page).fill('Lunch at noon?')
  const { page } = await hq.relaunch()
  await openJasper(page)
  await expect(card(page)).toContainText('Edited')
  await expect(card(page)).toContainText('Lunch at noon?')
  await page.screenshot({ path: info.outputPath('edited-draft.png'), scale: 'css' })
  await card(page).getByRole('button', { name: 'Edit draft' }).click()
  await expect(words(page)).toHaveValue('Lunch at noon?')
  await card(page).getByRole('button', { name: 'Use original' }).click()
  await expect(words(page)).toHaveValue('Can we meet at the studio?')
  await words(page).fill('Lunch at one?')
  await card(page).getByRole('button', { name: 'Send', exact: true }).click()
  await expect(card(page).locator('.result-receipt')).toHaveText('Send it with my edits')
  expect(hq.server.calls.find((c) => c.method === 'prompt.submit')!.params.text).toContain('Lunch at one?')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('hq.draftEdits.v1'))).toBeNull()
})

test('answers being typed when the Bot stops waiting are sent as a message', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  const ask = (id: string) =>
    server.send('jasper', sid, 'clarify.request', {
      prompt_id: id,
      reason: 'The studio is open on both days.',
      question: 'Which day?',
      choices: ['Friday', 'Monday'],
    })
  ask('day')
  const live = page.getByRole('group', { name: 'Hermes request' })
  await live.getByRole('textbox', { name: 'Your answer' }).fill('Friday, after lunch')
  server.send('jasper', sid, 'clarify.settled', { prompt_id: 'day' })
  const late = page.getByRole('group', { name: 'Unsent answers' })
  await expect(late).toContainText('stopped waiting · your answers will be sent as a message')
  await expect(late.getByRole('textbox')).toHaveValue('Friday, after lunch')
  await expect(page.locator('.chat')).not.toContainText('Answered on another device')
  await page.screenshot({ path: info.outputPath('late-answer.png'), scale: 'css' })
  await late.getByRole('textbox').fill('Friday, at two')
  await late.getByRole('button', { name: 'Send' }).click()
  await expect(late).toHaveCount(0)
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.text))
    .toEqual([
      expect.stringMatching(
        /^\[Hermes HQ question q-[0-9a-f]{8}: answer\]\nMy answer to the question you asked earlier, which went unanswered:\n\nQ: Which day\?\nA: Friday, at two$/,
      ),
    ])
  await expect(page.locator('.message.user').last()).not.toContainText('[Hermes HQ')
  expect(server.calls.some((c) => c.method === 'clarify.respond')).toBe(false)
  // An untouched question just closes.
  ask('again')
  await expect(live).toBeVisible()
  server.send('jasper', sid, 'clarify.settled', { prompt_id: 'again' })
  await expect(live).toHaveCount(0)
  await expect(late).toHaveCount(0)
})

test('an answer that arrives too late comes back, and survives a quit on its own card', async ({
  hq,
}, info) => {
  const { page, server } = hq
  await jasper(page)
  server.send('jasper', sid, 'clarify.request', {
    prompt_id: 'day',
    reason: 'The studio is open on both days.',
    question: 'Which day?',
    choices: ['Friday', 'Monday'],
  })
  const live = page.getByRole('group', { name: 'Hermes request' })
  await live.getByRole('textbox', { name: 'Your answer' }).fill('Friday, after lunch')
  server.lateClarify = true
  await live.getByRole('textbox', { name: 'Your answer' }).press('Enter')
  const late = page.getByRole('group', { name: 'Unsent answers' })
  await expect(late.getByRole('textbox')).toHaveValue('Friday, after lunch')
  server.threads
    .get(sid)!
    .push({
      role: 'tool',
      row_id: 773,
      name: 'clarify',
      tool_call_id: 'ask-day',
      args: { question: 'Which day?', choices: ['Friday', 'Monday'] },
      text: JSON.stringify({ question: 'Which day?', user_response: '', timed_out: true, status: 'expired' }),
    })
  const { page: next } = await hq.relaunch()
  await openJasper(next)
  const card = next.locator('.result-card.clarify')
  await card
    .getByRole('button', { name: /answer/i })
    .first()
    .click()
  await expect(card.getByRole('textbox')).toHaveValue('Friday, after lunch')
  await next.screenshot({ path: info.outputPath('late-answer-after-quit.png'), scale: 'css' })
})

test('Stop and Send ends the reply and sends the chosen message first', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  await type(page, 'hold this')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await type(page, 'First in line')
  await type(page, 'hold the urgent one')
  await expect(queue(page)).toHaveCount(2)
  await page.screenshot({ path: info.outputPath('queue.png'), scale: 'css' })
  await queue(page).filter({ hasText: 'urgent' }).getByRole('button', { name: 'Stop and Send' }).click()
  await expect(queue(page)).toHaveCount(1)
  await expect(queue(page)).toContainText('First in line')
  const sends = server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params)
  expect(sends.at(-1)).toMatchObject({
    text: 'hold the urgent one',
    interrupt_admission_id: 'run-' + sends[0].input_id,
  })
  expect(sends.at(-1)!.queued).toBeUndefined()
  await expect(page.locator('.user .bubble').filter({ hasText: 'urgent' })).toHaveCount(1)
  // The next one in line needs no second message, only the stop. The rest of the queue is not held.
  await queue(page).getByRole('button', { name: 'Stop and Send' }).click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'session.interrupt').length).toBe(1)
  expect(server.calls.find((c) => c.method === 'session.interrupt')!.params.hold_queue).toBeUndefined()
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(4)
})

test.describe('with files', () => {
  test.use({ withAgent: true })
  test('a queued message with a file can be edited and keeps its place', async ({
    hq: { page, server, dir },
  }, info) => {
    const path = join(dir, 'Finish schedule.txt')
    await writeFile(path, 'Three coats of oil')
    await jasper(page)
    await type(page, 'hold this')
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    await page.locator('#composer').fill('Use this schedule')
    await drop(page, path)
    await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
    await page.locator('#composer').press('Enter')
    await expect(queue(page)).toHaveCount(1)
    await type(page, 'Then order the oil')
    await expect(queue(page)).toHaveCount(2)
    await queue(page).first().getByRole('button', { name: 'Edit queued message' }).click()
    const edit = queue(page).getByRole('textbox', { name: 'Queued message' })
    await expect(edit).toHaveValue('Use this schedule')
    await expect(page.locator('.queue')).not.toContainText('end of the queue')
    await edit.fill('Use this new schedule')
    await edit.press('Enter')
    await expect(edit).toHaveCount(0)
    await expect(queue(page)).toHaveCount(2)
    await expect(queue(page).first()).toContainText('Use this new schedule')
    await expect(queue(page).last()).toContainText('Then order the oil')
    await page.screenshot({ path: info.outputPath('edited-in-place.png'), scale: 'css' })
    expect(server.calls.filter((c) => c.method === 'file.attach')).toHaveLength(2)
    const bubble = page.locator('.message.user').filter({ hasText: 'Use this new schedule' })
    await expect(bubble).toHaveCount(1)
    await expect(bubble).toContainText('Finish schedule.txt')
    await expect(page.locator('.message.user').filter({ hasText: 'Use this schedule' })).toHaveCount(0)
  })
})

test('an edit whose message has already gone lands in the message box', async ({ hq: { page, server } }) => {
  await jasper(page)
  await type(page, 'hold this')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await type(page, 'Need a blue cover')
  await page.locator('#composer').fill('Next idea')
  await page.locator('.queue').getByRole('button', { name: 'Edit queued message' }).click()
  await page.locator('.queue').getByRole('textbox').fill('Need a green cover')
  server.queueReceipts.clear()
  server.send('jasper', sid, 'session.info', { running: true, pending: [] })
  await expect(page.locator('.queue')).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Need a green cover\nNext idea')
})

test('a chat Hermes no longer accepts offers a new chat with the same words', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  server.locked.add(sid)
  await type(page, 'Please keep these words')
  await expect(page.locator('.chat')).toContainText('This chat can’t take messages')
  await expect(page.locator('#composer')).toHaveValue('Please keep these words')
  await page.screenshot({ path: info.outputPath('locked-chat.png'), scale: 'css' })
  await page.getByRole('button', { name: 'Continue in New Chat' }).click()
  await expect(page.locator('.chat')).not.toContainText('This chat can’t take messages')
  await expect(page.locator('#composer')).toHaveValue('Please keep these words')
  await page.locator('#composer').press('Enter')
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'prompt.submit').at(-1)?.params.session_id)
    .not.toBe(sid)
})

test('a chat row says when its message was not delivered', async ({ hq: { page, server } }, info) => {
  server.threads.set('jasper-side', [{ row_id: 79, role: 'assistant', text: 'The poster is ready.' }])
  server.titles.set('jasper-side', 'Poster review')
  await jasper(page)
  await page.getByRole('tab', { name: 'Sessions', exact: true }).click()
  const list = otherChats(page)
  await list.getByRole('button', { name: /^Poster review/ }).click()
  await expect(page.locator('.chat-title')).toContainText('Poster review')
  server.failNext = true
  await type(page, 'This one is stuck')
  await expect(page.locator('.delivery')).toContainText('try again')
  await openJasper(page)
  const tab = page.getByRole('tab', { name: 'Sessions', exact: true })
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
  await expect(list.locator('.session-lost')).toHaveText('Not delivered')
  await expect(list).toContainText('This one is stuck')
  await page.screenshot({ path: info.outputPath('not-delivered.png'), scale: 'css' })
})
