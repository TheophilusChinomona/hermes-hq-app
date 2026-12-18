import { test, expect, jasper } from './support/fixture'

test('compare profiles and linked folders without switching Bots or showing private instructions', async ({
  hq: { page, server, resize },
}, info) => {
  server.souls.set('atlas', 'Do not show this instruction')
  for (const id of ['atlas', 'jasper'])
    server.projectLists.set(id, [
      { id: 'test-' + id, slug: 'studio', name: 'Studio', primary_path: '/Studio/' + id, created_at: 100 },
    ])
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft in Jasper')
  await page.getByRole('button', { name: 'Manage Bot' }).click()
  const manage = page.getByRole('main', { name: 'Bot Info' })
  await manage.getByRole('tab', { name: 'Profile & connections' }).click()
  await manage.getByRole('button', { name: 'Compare Bots' }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Compare Bots' })
  const field = panel.getByRole('searchbox')
  await expect(field).toBeFocused()
  await field.fill('@atlas')
  await field.press('Enter')
  const table = panel.getByRole('table', { name: 'Bot profiles' })
  await expect(table).toContainText('@jasper')
  await expect(table).toContainText('@atlas')
  await expect(table).toContainText('notes')
  await expect(table).not.toContainText('calendar')
  await expect(table).not.toContainText('Do not show')
  await expect(table.getByRole('row').filter({ hasText: 'Project folders' })).toContainText(
    '/Studio/jasper/Studio/atlas',
  )
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    if (theme === 'dark') await resize(520, 500)
    expect(await table.evaluate((t) => t.scrollWidth <= t.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('compare-' + theme + '.png'), scale: 'css' })
  }
  await panel.getByText('Choose another Bot').press('Enter')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('@atlas')
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await manage.getByRole('button', { name: 'Close Bot Info' }).click()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('combobox')
  await search.fill('compare bots')
  await search.press('Enter')
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep this draft in Jasper')
  expect(
    server.calls.filter((c) => ['profiles.configure', 'prompt.submit', 'session.create'].includes(c.method)),
  ).toHaveLength(0)
})
