import { expect, jasper, test } from './support/fixture'

test('in-chat helpers keep guidance and reports separate from the parent conversation', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const chat = page.locator('.chat')
  const draft = chat.getByLabel('Prompt', { exact: true })
  await draft.fill('Keep the samples together')
  const pill = chat.locator('.activity-pill')
  const shelf = chat.getByRole('region', { name: 'Activity', exact: true })
  const openHelpers = async () => {
    await pill.press('Enter')
    await shelf.locator('[data-kind=helpers]').press('Enter')
  }
  await expect(pill).toHaveCount(0)
  const emit = (type: string, p: Record<string, unknown>) =>
    server.send('jasper', 'jasper-main', 'subagent.' + type, { subagent_id: 'helper-1', ...p }, 'studio')
  server.child = true
  const goal = 'Check the files for Friday’s studio review'
  emit('start', { goal, model: 'Studio', started_at: Date.now() / 1000 - 76 })
  emit('tool', { tool_name: 'read_file', tool_preview: 'floor-plan.md', tool_count: 1 })
  emit('tool', { tool_name: 'search_files', tool_preview: 'Lighting options', tool_count: 2 })
  emit('progress', { text: 'Comparing the two finishes' })
  await expect(pill).toHaveText('1 helper')
  await openHelpers()
  await expect(shelf).toContainText('1 running')
  await expect(shelf.locator('.helper-row')).toContainText('Studio')
  await chat.screenshot({ path: 'test-results/helpers-list.png' })
  const row = shelf.locator('.helper-row').first()
  await row.press('Enter')
  await expect(shelf).toContainText('Reviewing the Friday drawings.')
  await expect(shelf).toContainText('2 tools')
  const field = shelf.getByRole('textbox', { name: 'Steer this helper' })
  await field.fill('Check the lighting first')
  await field.press('Escape')
  await row.press('Enter')
  await expect(field).toHaveValue('Check the lighting first')
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(field).toBeInViewport({ ratio: 1 })
      await expect(draft).toBeInViewport({ ratio: 1 })
      expect(await shelf.locator('.activity-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await page.mouse.move(1, 1)
      await chat.screenshot({
        path: 'test-results/helpers-' + width + '-' + colorScheme + '.png',
        scale: 'css',
      })
    }
  }
  await field.press('Enter')
  await expect(shelf).toContainText('Guidance queued.')
  await expect(field).toHaveValue('')
  await shelf.getByRole('button', { name: 'Stop', exact: true }).press('Enter')
  await shelf.getByText('Cancel').press('Enter')
  expect(server.child).toBe(true)
  await shelf.getByRole('button', { name: 'Stop', exact: true }).press('Enter')
  await shelf.getByText('Confirm stop').press('Enter')
  await expect(shelf).toContainText('Stop requested.')
  emit('complete', {
    status: 'interrupted',
    summary: 'Reviewed the lighting plan.',
    files_read: ['floor-plan.md'],
  })
  await expect(shelf).toContainText('Stopped')
  await expect(field).toHaveCount(0)
  await shelf.getByText('Reports & Steps').click()
  await expect(shelf).toContainText('Reviewed the lighting plan.')
  await expect(shelf).toContainText('Files · 1')
  await shelf.getByText('All helpers').press('Escape')
  await expect(shelf.locator('.helper-row')).toBeFocused()
  // Finished helpers leave the pill with the card. The Inspector keeps their reports.
  await page.keyboard.press('Escape')
  await expect(shelf).toHaveCount(0)
  await expect(pill).toHaveCount(0)
  await expect(draft).toHaveValue('Keep the samples together')
  const actions = server.calls.filter((c) => ['subagent.steer', 'subagent.interrupt'].includes(c.method))
  expect(actions).toHaveLength(2)
  expect(
    actions.every(
      (c) =>
        c.profile === 'jasper' &&
        c.params.session_id === 'jasper-main' &&
        c.params.subagent_id === 'helper-1',
    ),
  ).toBe(true)
  expect(actions[0].params.text).toBe('Check the lighting first')
})

test('hidden and workspace-covered helpers pause clocks and reads without dropping approvals or reports', async ({
  hq: { page, server },
}) => {
  await page.clock.install()
  await jasper(page)
  const reads = () =>
    ['bot_delivery.list', 'process.list', 'subagent.list', 'subagent.tail'].map(
      (method) => server.calls.filter((c) => c.profile === 'jasper' && c.method === method).length,
    )
  await expect.poll(reads).toEqual([1, 1, 1, 0])
  await page.clock.fastForward(12_000)
  expect(reads()).toEqual([1, 1, 1, 0])
  server.child = true
  const emit = (type: string, payload: Record<string, unknown>) =>
    server.send('jasper', 'jasper-main', type, payload)
  emit('subagent.start', { subagent_id: 'helper-1', goal: 'Compare samples' })
  const shelf = page.locator('.chat .activity-card')
  await page.locator('.chat .activity-pill').click()
  await shelf.locator('[data-kind=helpers]').click()
  await shelf.locator('.helper-row').click()
  await expect(shelf).toContainText('Reviewing the Friday drawings.')
  const clock = shelf.locator('.helper-status time')
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'Jobs', exact: true }).click()
  await expect(page.locator('.chat-layout')).toHaveAttribute('inert', '')
  const coveredAt = await clock.textContent()
  const before = reads()
  await page.clock.fastForward(65_000)
  expect(reads()).toEqual(before)
  expect(await clock.textContent()).toBe(coveredAt)
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(clock).not.toHaveText(coveredAt!)
  await expect.poll(() => reads()[3]).toBe(before[3] + 1)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const hiddenAt = await clock.textContent()
  const hidden = reads()
  await page.clock.fastForward(65_000)
  expect(reads()).toEqual(hidden)
  expect(await clock.textContent()).toBe(hiddenAt)
  server.child = false
  emit('subagent.complete', { subagent_id: 'helper-1', status: 'completed', summary: 'Samples matched.' })
  emit('approval.request', { prompt_id: 'sample', description: 'Review samples?', choices: ['once', 'deny'] })
  await expect(shelf).toContainText('Samples matched.')
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText('Review samples?')
  expect(reads()).toEqual(hidden)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => reads()[0]).toBe(hidden[0] + 1)
  await expect(shelf).toContainText('Samples matched.')
  expect(reads()[3]).toBe(hidden[3])
  expect(server.calls.some((c) => c.method === 'approval.respond')).toBe(false)
})

test('a terminal completion retires a job even when an older list arrives last', async ({
  hq: { page, server },
}) => {
  let release!: (value: unknown) => void
  const slow = new Promise(resolve => { release = resolve })
  const answer = server.answer.bind(server)
  let reads = 0
  server.answer = (profile, method, params) => {
    if (method !== 'process.list' || profile !== 'jasper') return answer(profile, method, params)
    if (++reads === 1) return slow
    return { processes: [{ session_id: 'old-job', status: 'exited', exit_code: 0 }] }
  }
  await jasper(page)
  await expect.poll(() => reads).toBe(1)
  server.send('jasper', 'jasper-main', 'terminal.close', { process_id: 'old-job' })
  await expect.poll(() => reads).toBe(2)
  await page.evaluate(() => window.hq.rpc('jasper','model.options',{}))
  release({ processes: [
    { session_id: 'old-job', status: 'running' },
    { session_id: 'still-running', status: 'running' },
  ] })
  await expect(page.locator('.chat .activity-pill')).toHaveText('1 background')
  expect(reads).toBe(2)
})

test('a failing process list backs off and a terminal event wakes the matching chat', async ({
  hq: { page, server },
}) => {
  await page.clock.install()
  const answer = server.answer.bind(server)
  let attempts = 0
  server.answer = (profile, method, params) => {
    if (profile === 'jasper' && method === 'process.list' && ++attempts <= 2)
      throw Error('Temporarily unavailable')
    return answer(profile, method, params)
  }
  await jasper(page)
  const settle = () => page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
  await expect.poll(() => attempts).toBe(1)
  await settle()
  await page.clock.fastForward(16_000)
  await expect.poll(() => attempts).toBe(2)
  await settle()
  await page.clock.fastForward(16_000)
  expect(attempts).toBe(2)
  server.worker = true
  server.send('jasper', 'jasper-main', 'tool.complete', {
    name: 'terminal',
    tool_id: 'render',
    result_text: 'Started',
  })
  await expect(page.locator('.chat .activity-pill')).toHaveText('1 background')
  expect(attempts).toBe(3)
})

test('a failed helper asks for attention until its report has been read', async ({ hq: { page, server } }) => {
  await jasper(page)
  const pill = page.locator('.chat .activity-pill')
  const card = page.locator('.chat .activity-card')
  const emit = (id: string, type: string, payload: Record<string, unknown> = {}) =>
    server.send('jasper', 'jasper-main', 'subagent.' + type, { subagent_id: id, goal: 'Compare ' + id, ...payload })
  emit('paper', 'start')
  emit('ink', 'start')
  await expect(pill).toHaveText('2 helpers')
  emit('paper', 'complete', { status: 'completed' })
  emit('ink', 'complete', { status: 'failed', summary: 'The ink sample is missing.' })
  await expect(pill).toHaveText('1 helper failed')
  await pill.click()
  await expect(card).toContainText('The ink sample is missing.')
  emit('ribbon', 'start')
  emit('ribbon', 'complete', { status: 'failed', summary: 'The ribbon is torn.' })
  await expect(card).toContainText('1 failed')
  await card.getByRole('button', { name: 'Collapse activity' }).click()
  await expect(pill).toHaveText('1 helper failed')
  await pill.click()
  await expect(card).toContainText('The ribbon is torn.')
  await card.getByRole('button', { name: 'Collapse activity' }).click()
  await expect(card).toHaveCount(0)
  await expect(pill).toHaveCount(0)
})
