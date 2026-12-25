import { test, expect } from './support/fixture'
import { linkedHistory } from './support/linked-history'

const failedTask = '[IMPORTANT: Background process proc_sample completed (exit code 1).\nCommand: # Checking the blue samples\nprintf sample\nOutput:\nSample failure output\n]'

test('failed work opens closed, search reveals it, and a manual disclosure survives a running turn', async ({ hq: { page, server, resize } }) => {
  const sid = 'jasper-main'
  server.threads.set(sid, [
    { role: 'user', row_id: 1, text: failedTask, content: failedTask, display_kind: 'process_complete',
      display_metadata: { exit_code: 1, command: '# Checking the blue samples\nprintf sample' }, timestamp: Date.now() / 1000 },
    { role: 'user', row_id: 2, text: 'Subagent Task Failed: Inspecting the frame\n--- ERROR ---\nThe sample fixture failed.',
      display_kind: 'async_delegation_complete', display_metadata: { failed: true }, timestamp: Date.now() / 1000 },
    { role: 'assistant', row_id: 3, text: 'Your draft is unchanged.', timestamp: Date.now() / 1000 },
  ])
  await page.locator('.bot-button[data-profile="jasper"]').click()
  const process = page.locator('details.chat-update[data-mid="row:1"]')
  const helper = page.locator('details.chat-update[data-mid="row:2"]')
  await expect(process).toBeVisible()
  await expect(process).not.toHaveAttribute('open', '')
  await expect(helper).not.toHaveAttribute('open', '')
  await expect(process.locator('summary')).toContainText('Background task failed · Checking the blue samples')
  await expect(process.locator('summary [title]')).toHaveAttribute('title', 'Background task failed · Checking the blue samples')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await resize(520, 500)
    await process.scrollIntoViewIfNeeded()
    await page.mouse.move(0, 0)
    await expect(process).not.toHaveAttribute('open', '')
    await page.screenshot({ path: test.info().outputPath('background-failure-' + colorScheme + '.png') })
  }
  await resize(1440, 900)
  await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
  await page.getByRole('menuitem', { name: /^Find in chat/ }).click()
  const find = page.getByRole('textbox', { name: 'Find in chat' })
  await find.fill('blue samples')
  await expect(process).toHaveAttribute('open', '')
  await find.press('Escape')
  if (await process.getAttribute('open') !== null) await process.locator('summary').click()
  await process.locator('summary').click()
  await expect(process).toHaveAttribute('open', '')
  server.active.set(sid, 'new-work')
  server.send('jasper', sid, 'message.start', {}, 'new-work')
  server.send('jasper', sid, 'message.interim', { text: 'Reviewing the frame.' }, 'new-work')
  await expect(page.locator('.chat')).toContainText('Reviewing the frame.')
  await expect(process).toHaveAttribute('open', '')
  server.send('jasper', sid, 'message.complete', { text: 'The frame is ready.', status: 'completed' }, 'new-work')
  server.active.delete(sid)
  await expect(page.locator('.chat')).toContainText('The frame is ready.')
  await expect(process).toHaveAttribute('open', '')
  await page.locator('.bot-button[data-profile="atlas"]').click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await page.locator('.bot-button[data-profile="jasper"]').click()
  await expect(process).toBeVisible()
  await expect(process).not.toHaveAttribute('open', '')
})

test('linked failures stay visible but closed and a manual opening survives updates', async ({ hq }) => {
  const raw = [
    { role: 'user', row_id: 1, text: failedTask, content: failedTask, display_kind: 'process_complete',
      display_metadata: { exit_code: 1, command: '# Checking the blue samples\nprintf sample' }, timestamp: Date.now() / 1000 },
    { role: 'assistant', row_id: 2, text: 'Your report is unchanged.', timestamp: Date.now() / 1000 },
  ]
  const linked = await linkedHistory(hq, raw)
  try {
    const notice = linked.chat.locator('details.chat-update').filter({ hasText: 'Background task failed' })
    await expect(notice).toBeVisible()
    await expect(notice).not.toHaveAttribute('open', '')
    await expect(notice.locator('summary')).toContainText('Checking the blue samples')
    await notice.locator('summary').click()
    linked.studio.active.set('jasper-main', 'new-work')
    linked.studio.send('jasper', 'jasper-main', 'message.start', {}, 'new-work')
    linked.studio.send('jasper', 'jasper-main', 'message.interim', { text: 'Checking your report.' }, 'new-work')
    await expect(linked.chat).toContainText('Checking your report.')
    await expect(notice).toHaveAttribute('open', '')
    linked.studio.send('jasper', 'jasper-main', 'message.complete', { text: 'Your report is ready.', status: 'completed' }, 'new-work')
    linked.studio.active.delete('jasper-main')
    await expect(linked.chat).toContainText('Your report is ready.')
    await expect(notice).toHaveAttribute('open', '')
    await hq.page.keyboard.press('Escape')
    await hq.page.getByTitle('Jasper · @jasper · Studio', { exact: true }).click()
    await expect(notice).not.toHaveAttribute('open', '')
  } finally { linked.close() }
})
