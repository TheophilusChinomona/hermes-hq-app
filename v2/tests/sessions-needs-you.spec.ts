import { test, expect, jasper } from './support/fixture'

async function sessions(page: import('@playwright/test').Page) {
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Sessions', exact: true }).click()
}

test('Sessions lists side chats rather than the Bots’ main chats, including when a main chat needs attention', async ({ hq: { page, server, resize } }) => {
  server.threads.set('jasper-sample', [{ role: 'assistant', row_id: 101, text: 'The sample report is ready.' }])
  server.titles.set('jasper-sample', 'Sample report')
  await jasper(page)
  server.send('jasper', 'jasper-main', 'clarify.request', {
    prompt_id: 'main-sample', question: 'Which finish?', reason: 'The sample board is ready.',
  })
  await expect(page.getByRole('group', { name: 'Hermes request' })).toBeVisible()
  await sessions(page)
  const rows = page.locator('#session-list .session-conversation')
  await expect(rows.filter({ hasText: 'Sample report' })).toBeVisible()
  await page.screenshot({ path: 'docs/evidence/sessions-needs-you/main-chats.png', scale: 'css' })
  await expect(rows).toHaveCount(1)
  for (const [width, height] of [[1440, 900], [520, 500]]) {
    await resize(width, height)
    if (width === 520) await page.getByRole('button', { name: 'Show sidebar' }).click()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.screenshot({ path: `docs/evidence/sessions-needs-you/side-chats-${width}-${colorScheme}.png`, scale: 'css' })
    }
  }
})

test('project rows exclude main Bot Chats and do not trust a stale needs_input summary', async ({ hq: { page, server } }) => {
  server.threads.set('jasper-sample', [{ role: 'assistant', row_id: 101, text: 'The report is ready.' }])
  server.titles.set('jasper-sample', 'Sample report')
  server.projectLists.set('jasper', [{ id: 'samples', name: 'Sample boards', slug: 'samples', created_at: 100 }])
  server.projectRows.set('jasper/samples', [
    { id: 'jasper-main', title: 'Bot Chat', status: 'needs_input' },
    { id: 'jasper-sample', title: 'Sample report', status: 'needs_input' },
  ])
  await jasper(page)
  await sessions(page)
  const main = page.getByRole('complementary', { name: 'Sessions', exact: true })
  await main.getByRole('button', { name: 'Projects', exact: true }).click()
  await main.getByRole('button', { name: /^Sample boards/ }).click()
  const rows = main.locator('.project-conversation')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Sample report')
  await expect(rows).not.toContainText('Needs you')
})

for (const kind of ['clarify', 'approval'] as const) {
  test(`Sessions releases an expired ${kind} without a settlement event`, async ({ hq: { page, server, resize } }) => {
    const sid = 'jasper-sample'
    server.threads.set(sid, [{ role: 'assistant', row_id: 101, text: 'The sample report is ready. Let me know if you need anything else.' }])
    server.titles.set(sid, 'Sample report')
    await jasper(page)
    await page.clock.install()
    await sessions(page)
    const row = page.locator('#session-list .session-conversation').filter({ hasText: 'Sample report' })
    await row.click()
    await expect(page.locator('#composer')).toBeVisible()
    server.send('jasper', sid, `${kind}.request`, {
      prompt_id: 'sample-finish', request_id: 'sample-finish', question: 'Which finish?',
      reason: 'The sample board is ready.', remaining_s: 30, choices: kind === 'approval' ? ['once', 'deny'] : ['Brass', 'Copper'],
    })
    await expect(page.getByRole('group', { name: 'Hermes request' })).toBeVisible()
    const needs = page.locator('#session-list .section-title').filter({ hasText: /^Needs you$/ })
    await expect(needs).toBeVisible()
    await expect(needs.locator('..')).toContainText('Sample report')
    await page.clock.fastForward(31_000)
    await expect(needs).toHaveCount(0)
    await expect(row).toBeVisible()
    for (const [width, height] of [[1440, 900], [520, 500]]) {
      await resize(width, height)
      if (width === 520) await page.getByRole('button', { name: 'Show sidebar' }).click()
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.screenshot({ path: `docs/evidence/sessions-needs-you/expired-${kind}-${width}-${colorScheme}.png`, scale: 'css' })
      }
    }
    expect(server.calls.filter(c => ['clarify.respond', 'approval.respond', 'prompt.submit'].includes(c.method))).toHaveLength(0)
  })
}

test('a settled request and a background question notice do not keep Sessions in Needs you', async ({ hq: { page, server } }) => {
  const sid = 'jasper-sample'
  server.threads.set(sid, [{ role: 'assistant', row_id: 101, text: 'The sample report is ready. Let me know if you need anything else.' }])
  server.titles.set(sid, 'Sample report')
  await jasper(page)
  await sessions(page)
  await page.locator('#session-list .session-conversation').filter({ hasText: 'Sample report' }).click()
  server.send('jasper', sid, 'clarify.request', { prompt_id: 'sample-finish', question: 'Which finish?', reason: 'The sample board is ready.' })
  const needs = page.locator('#session-list .section-title').filter({ hasText: /^Needs you$/ })
  await expect(needs).toBeVisible()
  server.send('jasper', sid, 'clarify.settled', { prompt_id: 'sample-finish' })
  await expect(needs).toHaveCount(0)
  server.send('jasper', sid, 'notification.show', { key: 'sample-process', text: 'Sample process finished', question: true, level: 'info' })
  await expect(page.getByText('Sample process finished', { exact: true })).toBeVisible()
  await expect(needs).toHaveCount(0)
  server.send('jasper', sid, 'message.complete', { text: 'The sample report is ready. Let me know if you need anything else.', status: 'completed' })
  await expect(needs).toHaveCount(0)
})
