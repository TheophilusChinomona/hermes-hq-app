import type { Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { test, expect, jasper } from './support/fixture'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
async function typeAndSend(page: Page, text: string) {
  const input = page.getByRole('textbox', { name: 'Prompt' })
  await input.fill(text)
  await expect(page.locator('.compose-bar .send')).toBeEnabled()
  await input.press('Enter')
}
test('a stream can finish in another bot without disturbing the current draft', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await typeAndSend(page, 'hold the reply')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveAttribute('placeholder', 'Message Atlas')
  await page.locator('#composer').fill('leave this here')
  server.complete('jasper', 'I finished that review.')
  await expect(page.getByRole('button', { name: /Jasper.*Unread/ })).toBeVisible()
  await expect(page.locator('#composer')).toHaveValue('leave this here')
  await expect(page.locator('.chat')).not.toContainText('I finished that review.')
  await page.getByRole('button', { name: /Jasper.*Unread/ }).click()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('I finished that review.')
  await expect(page.locator('#composer')).toHaveValue('')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('leave this here')
  await page.reload()
  await expect(page.locator('#composer')).toHaveValue('leave this here')
  expect(server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.profile)).toEqual(['jasper'])
})
test('admission failure can retry the same input and finish once', async ({ hq: { page, server } }) => {
  await jasper(page)
  server.failNext = true
  await typeAndSend(page, 'Please retry this')
  await expect(page.locator('.delivery')).toContainText('try again')
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received Please retry this')
  await expect(page.locator('.user .bubble').filter({ hasText: 'Please retry this' })).toHaveCount(1)
  const submissions = server.calls.filter((c) => c.method === 'prompt.submit')
  expect(submissions).toHaveLength(2)
  expect(submissions[0].params.input_id).toBe(submissions[1].params.input_id)
})
test('approval, clarification, tool output, links and saved messages', async ({ hq: { page, server } }) => {
  await jasper(page)
  await typeAndSend(page, 'approval demo')
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText('Read the sample notes?')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Decision received.')
  expect(server.calls.find((c) => c.method === 'approval.respond')?.params).toMatchObject({
    choice: 'once',
    session_id: 'jasper-main',
    execution_generation: 1,
    prompt_id: 'p1',
  })
  await typeAndSend(page, 'clarify demo')
  const friday=page.getByRole('button',{name:'Friday',exact:true})
  await friday.click()
  await expect(friday).toHaveAttribute('aria-pressed','true')
  expect(server.calls.some(c=>c.method==='clarify.respond')).toBe(false)
  await page.getByRole('group',{name:'Hermes request'}).getByRole('button',{name:'Submit'}).click()
  await expect(page.locator('.prompt')).toHaveCount(0)
  expect(server.calls.find((c) => c.method === 'clarify.respond')?.params.answer).toBe('Friday')
  await typeAndSend(page, 'tool demo')
  await page.locator('.tool-group>summary').click()
  await page.locator('.tool-group details summary').click()
  await expect(page.locator('.tool-group pre').last()).toHaveText('Sample notes')
  const bubble = page.locator('.assistant .bubble').last()
  await bubble.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Save to Library' }).click()
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.library')).toContainText('Saved messages')
  await expect(page.locator('.library')).toContainText('example.org')
  await page.locator('.library input').fill('nonexistent')
  await expect(page.locator('.library')).toContainText('No results')
  await page.locator('.library input').fill('')
  await page.locator('.library .row').first().click()
  await expect(page.locator('.message.match')).toHaveCount(1)
})
test('queue, remove and stop affect just the target chat', async ({ hq: { page, server } }) => {
  await jasper(page)
  await typeAndSend(page, 'hold it')
  await page.getByRole('button', { name: 'Stop reply' }).waitFor()
  await typeAndSend(page, 'One more detail')
  await expect(page.locator('.queue')).toContainText('One more detail')
  await page.getByRole('button', { name: 'Cancel queued message' }).click()
  await expect(page.locator('.queue')).toHaveCount(0)
  await page.getByRole('button', { name: 'Stop reply' }).click()
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
  const calls = server.calls.filter((x) => x.method === 'prompt.cancel' || x.method === 'session.interrupt')
  expect(calls.map((c) => c.params.session_id)).toEqual(['jasper-main', 'jasper-main'])
  expect(calls[1].params.hold_queue).toBe(true)
})
test('an interrupted reply needs a successful worker check and separate confirmation, without resending', async ({
  hq: { page, server },
}) => {
  const sid = 'jasper-main'
  const row = { admission_id: 'lost', execution_generation: 7, ref: { session_id: sid },
    text: 'private continuation', status: 'unknown', display_kind: 'hidden' }
  server.queueReceipts.set('lost', { ...row, detached_hold: { remaining_s: 0 } })
  const answer = server.answer.bind(server)
  let alive = true
  server.answer = (profile, method, p) => {
    if (method === 'prompt.recheck_detached_hold') {
      if (alive) return { status: 'unverified' }
      server.queueReceipts.set('lost', row)
      return { status: 'dead' }
    }
    if (method === 'prompt.resolve_unknown') {
      server.queueReceipts.delete('lost')
      return { ...row, status: 'terminal' }
    }
    return answer(profile, method, p)
  }
  await jasper(page)
  const queue = page.locator('.queue')
  await expect(queue).not.toContainText('private continuation')
  await page.locator('#composer').fill('Keep my draft')
  const recheck = queue.getByRole('button', { name: 'Check again' })
  await recheck.click()
  await expect(page.getByText(/Hermes can’t confirm/)).toBeVisible()
  await expect(queue.getByRole('button', { name: 'Review' })).toHaveCount(0)
  alive = false
  await recheck.click()
  await queue.getByRole('button', { name: 'Review' }).click()
  await queue.getByRole('button', { name: 'Cancel' }).click()
  expect(server.calls.some(c => c.method === 'prompt.resolve_unknown')).toBe(false)
  await queue.getByRole('button', { name: 'Review' }).click()
  await queue.getByRole('button', { name: 'End reply' }).click()
  await expect(queue).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  expect(server.calls.filter(c => c.method === 'prompt.resolve_unknown').map(c => c.params))
    .toEqual([{ session_id: sid, admission_id: 'lost', execution_generation: 7 }])
  expect(server.calls.some(c => c.method === 'prompt.submit')).toBe(false)
})
test('cancel waits for Hermes, keeps the running reply and draft, and targets one queue entry', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  await typeAndSend(page, 'hold this')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await typeAndSend(page, 'One more detail')
  const queue = page.locator('.queue')
  const cancel = queue.getByRole('button', { name: 'Cancel queued message' })
  const checkQueue = async () => {
    await expect(cancel).toBeInViewport({ ratio: 1 })
    const { violations } = await new AxeBuilder({ page }).setLegacyMode().include('.queue').analyze()
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
  }
  await expect(cancel).toBeVisible()
  const [id] = server.queueReceipts.keys()
  await page.locator('#composer').fill('My draft')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await checkQueue()
  server.queueCancellation = 'completed'
  await cancel.press('Enter')
  await expect(page.getByText(/Couldn’t confirm cancellation/).first()).toBeVisible()
  await expect(queue).toContainText('One more detail')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  server.queueCancellation = 'cancelled'
  await checkQueue()
  await cancel.press('Space')
  await expect(queue).toHaveCount(0)
  await expect(page.locator('.message.user').filter({ hasText: 'One more detail' })).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('My draft')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  const calls = server.calls.filter((c) => c.method === 'prompt.cancel' || c.method === 'session.interrupt')
  expect(calls).toHaveLength(2)
  for (const call of calls) {
    expect(call.method).toBe('prompt.cancel')
    expect(call.params).toMatchObject({ session_id: 'jasper-main', admission_id: id })
  }
})
test('cancel a queued bubble from its context menu or inline footer', async ({ hq: { page, server } }) => {
  await jasper(page)
  await typeAndSend(page, 'hold this')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await typeAndSend(page, 'First follow up')
  await typeAndSend(page, 'Second follow up')
  await page.locator('#composer').fill('Keep this draft')

  const first = page.locator('.message.user').filter({ hasText: 'First follow up' })
  await expect(first.locator('.delivery')).toContainText('Queued')
  await expect(first.locator('.delivery').getByRole('button', { name: 'Cancel' })).toBeVisible()
  await first.locator('.bubble').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Cancel message' }).click()
  await expect(first).toHaveCount(0)

  const second = page.locator('.message.user').filter({ hasText: 'Second follow up' })
  await second.locator('.delivery').getByRole('button', { name: 'Cancel' }).click()
  await expect(second).toHaveCount(0)
  await expect(page.locator('.queue')).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  expect(server.calls.filter((c) => c.method === 'prompt.cancel')).toHaveLength(2)
  expect(server.calls.filter((c) => c.method === 'session.interrupt')).toHaveLength(0)
})
test('choose, inspect, remove and send a local attachment', async ({ hq: { page, app, server, dir } }) => {
  await jasper(page)
  const path = join(dir, 'notes.txt')
  await writeFile(path, 'Blue pencil, two samples')
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ filePaths: [file], canceled: false })
  }, path)
  const add = async () => {
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Add files' }).click()
    await expect(page.locator('.attachment-tray')).toContainText('notes.txt')
  }
  await add()
  await page.locator('.file-chip button').first().click()
  await expect(page.locator('.file-dialog')).toContainText('Blue pencil')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Remove notes.txt' }).click()
  await expect(page.locator('.file-chip')).toHaveCount(0)
  await add()
  await typeAndSend(page, 'Read the list')
  await expect.poll(() => server.calls.filter((x) => x.method === 'file.attach').length).toBe(1)
  expect(server.calls.find((x) => x.method === 'file.attach')?.params.path).toBe(path)
  expect(server.calls.find((x) => x.method === 'prompt.submit')?.params.text).toContain('@file:' + path)
})
test('new conversations stay separate and appear in chat history', async ({ hq: { page, server } }) => {
  await jasper(page)
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'New chat', exact: false }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  await typeAndSend(page, 'other topic')
  await expect(page.locator('.assistant .bubble')).toHaveText('Received other topic')
  await page.getByRole('button', { name: 'Back to Jasper' }).click()
  await expect(page.locator('.chat')).not.toContainText('other topic')
  await page.locator('.bot-button[data-profile="jasper"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Chat history' }).click()
  await page.getByRole('option', { name: /Other chat/ }).click()
  await expect(page.locator('.assistant .bubble')).toHaveText('Received other topic')
  await typeAndSend(page, 'continue here')
  await expect(page.locator('.assistant .bubble').last()).toHaveText('Received continue here')
  const sessions = server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.session_id)
  expect(sessions[0]).toBe(sessions[1])
  expect(sessions[0]).not.toBe('jasper-main')
})
test('model selection preserves the draft and applies to the submitted prompt', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('Review the studio schedule')
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Model' }).click()
  await page.getByRole('button', { name: 'review', exact: true }).click()
  await page.getByRole('button', { name: 'Use model' }).click()
  await expect(page.locator('#composer')).toHaveValue('Review the studio schedule')
  expect(server.calls.filter((x) => x.method === 'prompt.submit')).toHaveLength(0)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect
    .poll(() => server.calls.find((c) => c.method === 'prompt.submit')?.params.model_override)
    .toEqual({ provider: 'fixture', model: 'review' })
})

test('a multiple-choice clarification waits for all the requested choices and optional text', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await typeAndSend(page, 'pick several')
  const prompt = page.locator('.prompt')
  const submit = prompt.getByRole('button', { name: 'Submit' })
  await expect(submit).toBeDisabled()
  for (const name of ['Blue', 'Green', 'Brown', 'Green']) await prompt.getByRole('button', { name }).click()
  await expect(prompt.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'false')
  await prompt.getByRole('textbox', { name: 'Your answer' }).fill('Cream')
  expect(server.calls.some((c) => c.method === 'clarify.respond')).toBe(false)
  await submit.click()
  await expect(prompt).toHaveCount(0)
  expect(JSON.parse(server.calls.find((c) => c.method === 'clarify.respond')!.params.answer)).toEqual([
    'Blue',
    'Brown',
    'Cream',
  ])
})
test('editing a queued message uses its own request and keeps the next draft', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await typeAndSend(page, 'hold this')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await typeAndSend(page, 'Need a blue cover')
  const bar = page.locator('.queue')
  await page.locator('#composer').fill('Do not submit this draft')
  const pencil = bar.getByRole('button', { name: 'Edit queued message' })
  const edit = bar.getByRole('textbox', { name: 'Queued message' })
  await pencil.click()
  await edit.fill('Not this')
  await edit.press('Escape')
  await expect(bar).toContainText('Need a blue cover')
  expect(server.calls.some((c) => c.method === 'prompt.replace_queued')).toBe(false)
  await pencil.click()
  await edit.fill('Use a green cover')
  await edit.press('Enter')
  await expect(bar).toContainText('Use a green cover')
  await expect(page.locator('.message.user').last()).toContainText('Use a green cover')
  await expect(page.locator('#composer')).toHaveValue('Do not submit this draft')
  const changed = server.calls.find((c) => c.method === 'prompt.replace_queued')!.params
  expect(changed.session_id).toBe('jasper-main')
  await bar.getByRole('button', { name: 'Send now' }).click()
  await expect(bar).toHaveCount(0)
  expect(server.calls.find((c) => c.method === 'prompt.steer_queued')!.params.admission_id).toBe(
    'revised-' + changed.submission_id,
  )
  await expect(page.locator('.delivery')).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(2)
})

test('Always allow names the rule first and closes when the request is settled elsewhere', async ({ hq: { page, server } }) => {
  await jasper(page)
  const ask = (id: string) => server.send('jasper', 'jasper-main', 'approval.request', {
    prompt_id: id, description: 'List sample files', command: 'ls /Users/me/samples', choices: ['once', 'always', 'deny'],
  })
  const answers = () => server.calls.filter((c) => c.method === 'approval.respond')
  ask('always-1')
  const card = page.getByRole('group', { name: 'Hermes request' })
  await card.getByRole('button', { name: 'Always allow' }).click()
  const confirm = page.getByRole('dialog', { name: 'Always Allow This Command?' })
  await expect(confirm).toContainText('won’t ask again before running commands that match “List sample files”')
  await expect(confirm.locator('pre')).toHaveText('ls /Users/me/samples')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(card).toBeVisible()
  expect(answers()).toEqual([])
  await card.getByRole('button', { name: 'Always allow' }).click()
  await expect(confirm).toBeVisible()
  server.send('jasper', 'jasper-main', 'request.cancel', { prompt_id: 'always-1' })
  await expect(confirm).toHaveCount(0)
  expect(answers()).toEqual([])
  ask('always-2')
  await card.getByRole('button', { name: 'Always allow' }).click()
  await confirm.getByRole('button', { name: 'Always Allow' }).click()
  await expect.poll(() => answers().map((c) => [c.params.prompt_id, c.params.choice])).toEqual([['always-2', 'always']])
})

test('a long queue counts its messages, folds after three and resumes from its heading', async ({ hq: { page, server } }, info) => {
  await jasper(page)
  await typeAndSend(page, 'hold it')
  await page.getByRole('button', { name: 'Stop reply' }).waitFor()
  const card = page.locator('.queue')
  for (const [i, words] of ['First note', 'Second note', 'Third note', 'Fourth note', 'Fifth note'].entries()) {
    await typeAndSend(page, words)
    await expect(card.getByRole('status')).toHaveText(i ? i + 1 + ' Queued · Send After This Reply' : 'Queued · Sends After This Reply')
  }
  await expect(card.locator(':scope > div')).toHaveCount(3)
  await card.getByRole('button', { name: 'Show 2 More' }).click()
  await expect(card).toContainText('Fifth note')
  await page.screenshot({ path: info.outputPath('queue-open.png'), scale: 'css' })
  await card.getByRole('button', { name: 'Show Less' }).click()
  await expect(card).not.toContainText('Fourth note')
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const reply = answer(profile, method, params)
    return method === 'session.resume' && profile === 'jasper' ? { ...(reply as object), queue_held: true } : reply
  }
  await page.reload()
  await expect(card.getByRole('status')).toHaveText('Queue Paused · 5 Messages')
  await expect(card.getByRole('button', { name: 'Resume' })).toHaveCount(1)
  await card.getByRole('button', { name: 'Resume' }).click()
  expect(server.calls.filter((c) => c.method === 'prompt.resume_queue').map((c) => c.params)).toEqual([{ session_id: 'jasper-main' }])
})
