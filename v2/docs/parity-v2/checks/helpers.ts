import { expect, jasper, test } from './support/fixture'

test('a newer helper-row focus choice survives returning from guidance', async ({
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
  await openHelpers()
  await expect(shelf).toContainText('1 running')
  await expect(shelf.locator('.helper-row')).toContainText('Studio')
  const row = shelf.locator('.helper-row').first()
  await row.press('Enter')
  await expect(shelf).toContainText('Reviewing the Friday drawings.')
  await expect(shelf).toContainText('2 tools')
  const field = shelf.getByRole('textbox', { name: 'Steer this helper' })
  await field.fill('Check the lighting first')
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
  // Focus the row as soon as it returns, before any queued focus restoration.
  await page.evaluate(() => {
    const shelf = document.querySelector('.activity-card')!
    const observe = new MutationObserver(() => {
      const row = shelf.querySelector<HTMLButtonElement>('.helper-row')
      if (!row) return
      observe.disconnect()
      row.focus()
      document.body.dataset.firstChoice = String(document.activeElement === row)
    })
    observe.observe(shelf, { childList: true, subtree: true })
  })
  await field.press('Escape')
  const before = await page.evaluate(
    () =>
      new Promise<{ choice: string | undefined; focused: string | undefined; row: boolean }>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const focused = document.activeElement
            done({
              choice: document.body.dataset.firstChoice,
              focused: focused?.getAttribute('aria-label') ?? undefined,
              row: focused?.matches('.helper-row') ?? false,
            })
          }),
        ),
      ),
  )
  console.log('Focus after two frames', JSON.stringify(before))
  expect(before.choice).toEqual('true')
  await page.keyboard.press('Enter')
  const collapsed = await pill.isVisible()
  console.log('Panel collapsed on Enter', collapsed)
  if (collapsed) {
    await openHelpers()
    await row.press('Enter')
  }
  await expect(field).toHaveValue('Check the lighting first')
  await expect(draft).toHaveValue('Keep the samples together')
  console.log('Helper guidance and parent draft retained')
  if (process.env.HQ_REQUIRE_PARITY === '1') {
    expect(before.row).toBe(true)
    expect(collapsed).toBe(false)
  }
})
