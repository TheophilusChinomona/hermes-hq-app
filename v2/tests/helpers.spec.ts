import { expect, jasper, test } from './support/fixture'

test('in-chat helpers keep guidance and reports separate from the parent conversation', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const chat = page.locator('.chat')
  const draft = chat.getByLabel('Prompt', { exact: true })
  await draft.fill('Keep the samples together')
  const shelf = chat.getByRole('region', { name: 'Helpers' })
  await expect(shelf).toHaveCount(0)
  const emit = (type: string, p: Record<string, unknown>) =>
    server.send('jasper', 'jasper-main', 'subagent.' + type, { subagent_id: 'helper-1', ...p }, 'studio')
  server.child = true
  const goal = 'Check the files for Friday’s studio review'
  emit('start', { goal, model: 'Studio', started_at: Date.now() / 1000 - 76 })
  emit('tool', { tool_name: 'read_file', tool_preview: 'floor-plan.md', tool_count: 1 })
  emit('tool', { tool_name: 'search_files', tool_preview: 'Lighting options', tool_count: 2 })
  emit('progress', { text: 'Comparing the two finishes' })
  await expect(shelf).toContainText('1 running')
  const expand = shelf.getByRole('button', { name: 'Expand helper activity' })
  await expand.press('Enter')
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
      expect(await shelf.locator('.helper-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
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
  await shelf.getByLabel('Collapse helper activity').press('Escape')
  await expect(expand).toBeFocused()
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
