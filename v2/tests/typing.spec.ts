import { expect, jasper, test } from './support/fixture'

test('the typing row names each tool once and folds the finished turn into its reply', async ({
  hq: { page, server, resize },
}) => {
  const request = 'Can you check the agenda and add a reminder to bring the samples?'
  server.threads.get('jasper-main')!.push({ role: 'user', row_id: 101, text: request })
  await resize(1440, 900)
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat')
  const working = chat.locator('.working-indicator')
  const summary = chat.locator('.tool-group')
  const tools = page.getByRole('tab', { name: 'Tool calls' })
  const emit = (type: string, data: Record<string, unknown> = {}) =>
    server.send('jasper', 'jasper-main', type, data, 'agenda')
  const read = { tool_id: 'read', name: 'read_file', args: { path: '/tmp/agenda.md' } }
  const write = { ...read, tool_id: 'write', name: 'write_file' }
  await expect(chat.locator('.user .bubble').last()).toHaveText(request)
  const start = Date.now()
  await page.clock.setFixedTime(start)
  emit('message.start')
  await expect(working).toContainText('Jasper is thinking…')
  emit('tool.start', read)
  await expect(working).toContainText('Jasper is reading agenda.md…')
  await expect(working).not.toContainText('/tmp/')
  await expect(summary).toHaveCount(0)
  for (const [width, height, suffix] of [
    [1440, 900, ''],
    [520, 500, '-small'],
  ] as const) {
    await resize(width, height)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(working).toBeInViewport({ ratio: 1 })
      expect(await working.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
      expect(await chat.locator('.transcript').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await page.mouse.move(8, 8)
      await chat.screenshot({ path: 'test-results/typing-' + colorScheme + suffix + '.png', scale: 'css' })
    }
  }

  await working.press('Enter')
  await expect(tools).toHaveAttribute('aria-selected', 'true')
  const step = page.getByRole('tabpanel').locator('.tool-step')
  await expect(step).toContainText('Running')
  await expect(step).toContainText('Reading agenda.md')
  emit('tool.complete', { ...read, result_text: 'Friday review' })
  await expect(step).not.toContainText('Running')
  await expect(step).toContainText('Read a file')
  await page.getByRole('button', { name: 'Close details' }).click()
  await expect(working).toContainText('Jasper is reading agenda.md…')
  await page.clock.setFixedTime(start + 12000)
  emit('tool.start', write)
  await expect(working).toContainText('0:12')
  await expect(working).toContainText('Jasper is writing agenda.md…')
  await expect(summary).toHaveCount(0)
  emit('tool.complete', { ...write, result_text: 'Saved' })
  emit('message.delta', { text: 'I added', offset: 0, segment: 1 })
  const answer = chat.locator('.assistant .bubble').last()
  await expect(answer).toHaveText('I added')
  await expect(working).toHaveCount(0)
  await expect(summary).toHaveCount(0)
  const reply = 'I added the reminder to Friday’s agenda.'
  emit('message.complete', { text: reply, status: 'completed' })
  await expect(answer).toHaveText(reply)
  await expect(summary).toHaveCount(1)
  await expect(chat.locator('.tool-group > summary')).toContainText('Worked for 12s · 2 steps')
  await chat.locator('.tool-group > summary').press('Enter')
  await expect(summary.locator('details')).toHaveCount(2)
  await summary.locator('details summary').first().press('Enter')
  await expect(summary.getByText('Friday review', { exact: true })).toBeVisible()
})

test('turning off steps hides the live tool name but keeps its inspector available', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const working = page.locator('.chat .working-indicator')
  server.send('jasper', 'jasper-main', 'message.start', {}, 'notes')
  server.send(
    'jasper',
    'jasper-main',
    'tool.start',
    {
      name: 'read_file',
      tool_id: 'notes',
      args: { path: '/tmp/notes.txt' },
    },
    'notes',
  )
  await expect(working).toContainText('Jasper is reading notes.txt…')
  await working.click()
  const panel = page.getByRole('tabpanel', { name: 'Tool calls' })
  const show = panel.getByRole('switch', { name: 'Show steps in all chats' })
  await show.click()
  await expect(working).toContainText('Jasper is thinking…')
  await expect(working).not.toContainText('notes.txt')
  await expect(panel.locator('.tool-step')).toContainText('Running')
  await show.click()
  await expect(working).toContainText('Jasper is reading notes.txt…')
})

test('a reply thread opens its own live steps without losing the conversation', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  const pane = page.getByRole('complementary', { name: 'Reply thread' })
  const reply = page.getByRole('textbox', { name: 'Reply in thread' })
  await reply.fill('Which lighting should we use?')
  await reply.press('Enter')
  await expect(pane.locator('.assistant .bubble')).toContainText('Try daylight')
  const sid = String(server.calls.find((c) => c.method === 'prompt.submit')!.params.session_id)
  server.send('jasper', sid, 'message.start', {}, 'thread-check')
  server.send('jasper', sid, 'tool.start', { tool_id: 'thread-1', name: 'web_search' }, 'thread-check')
  const typing = pane.locator('.working-indicator')
  await expect(typing).toContainText('Jasper is searching the web…')
  await typing.press('Enter')
  await expect(pane.locator('.tool-group details')).toBeVisible()
  await expect(page.locator('.chat .working-indicator')).toHaveCount(0)
  server.send('jasper', sid, 'message.complete', { status: 'interrupted' }, 'thread-check')
  await expect(typing).toHaveCount(0)
  await expect(pane).toContainText('Stopped')
})

test('Live tool placement is independent of completed steps and keeps the model and draft', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Keep this question')
  const emit = (name: string, data: Record<string, unknown> = {}) =>
    server.send('jasper', 'jasper-main', name, data, 'layout')
  const read = { tool_id: 'read', name: 'read_file', args: { path: '/tmp/agenda.md' } }
  emit('message.start')
  emit('tool.start', read)
  const working = page.locator('.chat .working-indicator')
  await expect(working).toContainText('agenda.md')
  for (const [value, location] of [
    ['header', '.header-activity'],
    ['bottom', '.bottom-activity'],
    ['rows', '.live-tool-list.rows'],
    ['bubbles', '.live-tool-list.bubbles'],
  ]) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Settings navigation' }).click()
    await page
      .getByRole('dialog', { name: 'Settings' })
      .getByRole('button', { name: 'Chat & browser', exact: true })
      .click()
    await page.getByLabel('Live tool calls', { exact: true }).selectOption(value)
    if (value === 'bubbles') await page.getByRole('switch', { name: 'Show completed tool summaries' }).click()
    await page.keyboard.press('Escape')
    await expect(page.locator(location + ' .working-indicator')).toBeInViewport()
    await expect(page.locator('.chat-model')).toContainText('Studio')
    await expect(draft).toHaveValue('Keep this question')
    await page.screenshot({ path: info.outputPath('activity-' + value + '.png') })
  }
  emit('tool.complete', { ...read, result_text: 'Read' })
  emit('message.complete', { text: 'All done', status: 'completed' })
  await page.getByRole('button', { name: 'Show 1 tool call' }).click()
  await expect(page.locator('.chat .tool-group')).toHaveCount(1)
  await expect(draft).toHaveValue('Keep this question')
})

test('a local model API address stays in tool details and out of the composer', async ({
  hq: { page, server, resize },
}) => {
  const endpoint = 'http://127.0.0.1:8094/v1/models'
  server.threads
    .get('jasper-main')!
    .push(
      { row_id: 201, role: 'user', text: 'Is the local model ready?' },
      { row_id: 202, role: 'tool', tool_call_id: 'models', name: 'terminal', text: 'Checked ' + endpoint },
      { row_id: 203, role: 'assistant', text: 'The model is ready.' },
    )
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.chat .assistant .bubble').last()).toHaveText('The model is ready.')
  await resize(520, 500)
  const dock = page.locator('.chat .composer-dock')
  await expect(dock).toBeVisible()
  await expect(dock).not.toContainText('127.0.0.1')
  await expect(dock.locator('#composer')).toHaveValue('')
  const group = page.locator('.chat .tool-group').last()
  await group.locator(':scope > summary').press('Enter')
  await group.locator('details summary').first().press('Enter')
  await expect(group.getByText('Checked ' + endpoint, { exact: true })).toBeVisible()
})
