import { expect, jasper, otherChats, test } from './support/fixture'

const sid = 'jasper-main'
const dismiss = { name: 'Dismiss', exact: true }
const question = 'Which finish should we show at the studio review?'
const ask = {
  role: 'tool',
  row_id: 108,
  tool_call_id: 'finish',
  name: 'ask_to_act',
  args: { question, choices: ['Brass', 'Copper'], then: 'Update the agenda.' },
  text: '{"ok":true}',
}

test('dismissing a rich question folds only that card without sending a choice or a draft', async ({
  hq: { page, server, resize },
}) => {
  const rows = server.threads.get(sid)!
  rows.push(ask, {
    role: 'tool',
    row_id: 109,
    tool_call_id: 'time',
    name: 'clarify',
    text: JSON.stringify({
      outcome: 'timed_out',
      responses: [{ question: 'What time should we meet?', status: 'unanswered', user_response: null }],
    }),
  })
  await jasper(page)
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await prompt.fill('Keep my notes here')
  const count = await page.locator('.message.user').count()
  const card = page.locator('.result-card.ask')
  const late = page.locator('.result-card.clarify')
  const folded = page.locator('.result-stack .chat-update')
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(card.getByRole('button', dismiss)).toBeEnabled()
      expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await card.screenshot({
        path: 'test-results/question-' + width + '-' + colorScheme + '.png',
        scale: 'css',
      })
    }
  }
  await card.getByRole('button', dismiss).press('Space')
  await expect(folded.locator('summary')).toContainText('Dismissed')
  await expect(folded.locator('summary')).toContainText(question)
  await expect(folded.locator('summary')).toBeFocused()
  await expect(folded).not.toHaveAttribute('open', '')
  await folded.locator('summary').press('Enter')
  await expect(folded.locator('.markdown')).toContainText(question)
  await expect(folded.getByRole('button')).toHaveCount(0)
  await folded.locator('summary').press('Space')
  await expect(late.getByRole('button', { name: 'Answer question' })).toBeEnabled()
  await late.getByRole('button', { name: 'Answer question' }).click()
  await late.getByRole('textbox').fill('Unsubmitted answer')
  await late.getByRole('button', dismiss).click()
  await expect(folded).toHaveCount(2)
  await expect(prompt).toHaveValue('Keep my notes here')
  await expect(page.locator('.message.user')).toHaveCount(count)
  await page.screenshot({ path: 'test-results/question-folded-dark.png', scale: 'css' })
  rows.push({ ...ask, row_id: 110, tool_call_id: 'new-finish' })
  await page.reload()
  await expect(folded).toHaveCount(2)
  await expect(card.getByRole('button', dismiss)).toBeEnabled()
  await expect(page.locator('.message.user')).toHaveCount(count)
  await expect(page.locator('body')).not.toContainText('Unsubmitted answer')
  expect(
    server.calls.filter((c) => ['prompt.submit', 'clarify.respond', 'clarify.lock'].includes(c.method)),
  ).toEqual([])
})

test('a live dismissal skips only the reviewed question and never submits a staged choice', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await prompt.fill('Continue my draft')
  const count = await page.locator('.message.user').count()
  const card = page.getByRole('group', { name: 'Hermes request' })
  const original = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'clarify.respond') return original(profile, method, params)
    server.send(profile, sid, 'clarify.settled', { prompt_id: params.prompt_id })
    return { status: 'resolved', prompt_id: params.prompt_id }
  }
  server.send('jasper', sid, 'clarify.request', {
    prompt_id: 'finish',
    reason: 'The studio needs a sample board for Friday.',
    question,
    multi_select: true,
    choices: ['Brass', 'Copper'],
  })
  await card.getByRole('button', { name: 'Copper' }).click()
  await card.getByRole('textbox').fill('Unsubmitted idea')
  await card.getByRole('button', { name: 'Minimize request' }).click()
  await page.getByRole('button', { name: 'Answer request' }).click()
  await expect(card.getByRole('textbox')).toHaveValue('Unsubmitted idea')
  await card.screenshot({ path: 'test-results/question-live-light.png', scale: 'css' })
  await card.getByRole('button', dismiss).press('Enter')
  await expect(card).toHaveCount(0)
  const receipt = page.locator('.chat-update').filter({ hasText: 'Dismissed' })
  await expect(receipt.locator('summary')).toContainText('Dismissed')
  await expect(receipt.locator('summary')).toContainText(question)
  await expect(prompt).toBeFocused()
  await expect(receipt.locator('.markdown')).toBeHidden()
  await receipt.locator('summary').click()
  await expect(receipt.locator('.markdown')).toHaveText(question)
  await expect(page.getByText('Answered on another device')).toHaveCount(0)
  await expect(page.locator('.message.user')).toHaveCount(count)
  await expect(prompt).toHaveValue('Continue my draft')
  expect(server.calls.filter((c) => c.method === 'clarify.respond').map((c) => c.params)).toEqual([
    { session_id: sid, prompt_id: 'finish', execution_generation: 1, answer: '' },
  ])
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  await page.reload()
  await expect(receipt).toHaveCount(1)
  await expect(receipt.locator('.markdown')).toBeHidden()
  await page.screenshot({ path: 'test-results/question-folded-light.png', scale: 'css' })
  server.send('jasper', sid, 'approval.request', { prompt_id: 'approve', description: 'Read files?' })
  await expect(card).toContainText('Read files?')
  await expect(card.getByRole('button', dismiss)).toHaveCount(0)
})

test('dismissing a batch keeps locked answers and absorbs the matching tool result after reload', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const socket = server.sockets.get('jasper')!
  const responses: unknown[] = []
  socket.on('message', (data) => {
    const frame = JSON.parse(data.toString())
    if (frame.id === 'finish-batch' && frame.result) responses.push(frame.result)
  })
  const questions = [
    { qid: 'first', question },
    { qid: 'next', question: 'When?' },
  ]
  const tool = { name: 'clarify', tool_call_id: 'meeting', args: { questions } }
  server.send('jasper', sid, 'tool.start', tool)
  socket.send(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'finish-batch',
      method: 'clarify',
      params: { session_id: sid, questions, reason: 'The studio needs to schedule the review.', answers: { first: 'Copper' } },
    }),
  )
  const card = page.getByRole('group', { name: 'Hermes request' })
  await card.getByRole('textbox').fill('Not saved')
  await card.getByRole('button', dismiss).click()
  // The first answer is saved, so leaving the rest asks once.
  const confirm = page.getByRole('dialog', { name: 'Dismiss All Questions?' })
  await expect(confirm).toContainText('Saved answers will stay in place.')
  expect(responses).toEqual([])
  await confirm.getByRole('button', dismiss).click()
  await expect.poll(() => responses).toEqual([{}])
  await expect(card).toHaveCount(0)
  const result = JSON.stringify({
    outcome: 'cancelled',
    responses: [
      { question, status: 'answered', user_response: 'Copper' },
      { question: 'When?', status: 'unanswered', user_response: null },
    ],
  })
  server.send('jasper', sid, 'tool.complete', { ...tool, result })
  server.threads.get(sid)!.push({ ...tool, role: 'tool', row_id: 110, text: result })
  const receipt = page.locator('.chat-update').filter({ hasText: 'Dismissed' })
  await expect(receipt).toHaveCount(1)
  await receipt.locator('summary').click()
  await expect(receipt).toContainText('Copper · Saved')
  await expect(receipt).not.toContainText('Not saved')
  await expect(page.locator('.result-card.clarify')).toHaveCount(0)
  await page.reload()
  await expect(receipt).toHaveCount(1)
  await expect(page.locator('.result-card.clarify')).toHaveCount(0)
  expect(
    server.calls.some((c) => ['prompt.submit', 'clarify.lock', 'clarify.respond'].includes(c.method)),
  ).toBe(false)
})

test('dismissing the last unanswered card clears Needs you even after reopening the conversation', async ({
  hq: { page, server },
}) => {
  server.threads.get(sid)!.push(ask)
  await jasper(page)
  const drawer = otherChats(page)
  async function attention() {
    await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
    await drawer.getByRole('button', { name: 'All Bots', exact: true }).click()
    await drawer.getByLabel('Filter all chats').selectOption('attention')
  }
  await attention()
  await expect(drawer).toContainText('Needs you · Jasper')
  await page.keyboard.press('Escape')
  await page.locator('.result-card.ask').getByRole('button', dismiss).click()
  await expect(page.locator('.dismissed-question')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.dismissed-question')).toHaveCount(1)
  await attention()
  await expect(drawer).toContainText('Nothing needs your input')
})

test('a combined result keeps the dismissal and the submitted answer separate', async ({
  hq: { page, server },
}) => {
  const questions = [{ question }, { question: 'When?' }]
  const tool = { name: 'clarify', tool_call_id: 'meeting', args: { questions } }
  const rows = server.threads.get(sid)!
  rows.push({ ...tool, role: 'tool', tool_call_id: 'earlier', row_id: 105, text: '{"status":"expired"}' })
  await jasper(page)
  const original = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'clarify.respond') return original(profile, method, params)
    server.send(profile, sid, 'clarify.settled', { prompt_id: params.prompt_id })
    return { status: 'resolved', prompt_id: params.prompt_id }
  }
  const card = page.getByRole('group', { name: 'Hermes request' })
  server.send('jasper', sid, 'tool.start', tool)
  server.send('jasper', sid, 'clarify.request', { prompt_id: 'finish', reason: 'The studio needs a sample board.', question })
  await card.getByRole('button', dismiss).click()
  await expect(card).toHaveCount(0)
  server.send('jasper', sid, 'clarify.request', { prompt_id: 'time', reason: 'The studio needs a delivery time.', question: 'When?' })
  await card.getByRole('textbox').fill('Noon')
  await card.getByRole('button', { name: 'Submit' }).click()
  await expect(card).toHaveCount(0)
  const result = JSON.stringify({
    outcome: 'submitted',
    responses: [
      { question, status: 'skipped', user_response: null },
      { question: 'When?', status: 'answered', user_response: 'Noon' },
    ],
  })
  server.send('jasper', sid, 'tool.complete', { ...tool, result })
  rows.push({ ...tool, role: 'tool', row_id: 106, text: result })
  for (const reload of [false, true]) {
    if (reload) await page.reload()
    await expect(page.locator('.dismissed-question')).toHaveCount(1)
    await expect(page.locator('.result-card.clarify')).toHaveCount(1)
    await expect(page.locator('.result-card.clarify')).toContainText('Replaced')
    await expect(page.getByRole('button', { name: 'Answer question' })).toHaveCount(0)
    await expect(page.locator('.chat-update').filter({ hasText: 'Noon' })).toHaveCount(1)
  }
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  await drawer.getByRole('button', { name: 'All Bots', exact: true }).click()
  await drawer.getByLabel('Filter all chats').selectOption('attention')
  await expect(drawer).toContainText('Nothing needs your input')
  expect(server.calls.filter((c) => c.method === 'clarify.respond').map((c) => c.params.answer)).toEqual([
    '',
    'Noon',
  ])
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})
