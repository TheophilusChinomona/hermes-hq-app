import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'

test('chat info shows the pull request, prompt cache, message count and running commands', async ({
  hq: { page, server },
}) => {
  let state = 'open'
  const calls = services(server, ({ path, profile, body }) => {
    if (!path.endsWith('/pr-status')) return 404
    const [{ id }] = body.sessions as { id: string }[]
    return {
      sessions: [
        {
          profile,
          id,
          state,
          number: 12,
          items: [{ state, number: 12, title: 'New lamp', branch: 'lamp', base: 'main' }],
        },
      ],
    }
  })
  const base = server.answer.bind(server)
  let running = true
  server.answer = async (profile, method, q) => {
    if (profile === 'jasper' && method === 'process.list')
      return {
        processes: running
          ? [
              {
                session_id: 'lamp',
                status: 'running',
                command: 'npm run lamp',
                output_tail: 'warming up',
                watch_patterns: ['lamp ready'],
              },
            ]
          : [],
      }
    if (profile === 'jasper' && method === 'process.kill') {
      running = false
      return { status: 'killed' }
    }
    const result = await base(profile, method, q)
    if (profile === 'jasper' && method === 'session.resume') {
      const snapshot = result as { info: Record<string, unknown>; message_count: number }
      return {
        ...snapshot,
        message_count: 13,
        info: { ...snapshot.info, branch: 'lamp', usage: { cache_warm_until: Date.now() / 1000 + 3000 } },
      }
    }
    return result
  }
  await page.reload()
  await jasper(page)
  const mark = page.getByRole('button', { name: 'Pull request: Open #12' })
  await expect(mark).toBeVisible()
  expect(calls.filter((c) => c.path.endsWith('/pr-status')).every((c) => !('detail' in c.body))).toBe(true)
  await page.screenshot({ path: 'test-results/chat-pr-header.png' })
  await mark.click()
  const review = page.getByRole('dialog', { name: 'Branch and pull requests' })
  await expect(review).toContainText('New lamp')
  await page.keyboard.press('Escape')

  state = 'merged'
  server.send('jasper', 'jasper-main', 'message.start', {}, 'later')
  server.send('jasper', 'jasper-main', 'message.complete', { text: 'Merged it.' }, 'later')
  await expect(page.getByRole('button', { name: 'Pull request: Merged #12' })).toBeVisible()

  await page.getByRole('button', { name: /Model and controls for/ }).click()
  const model = page.getByRole('dialog').first()
  await model.getByRole('button', { name: 'Thinking & controls', exact: true }).click()
  await expect(model).toContainText('Merged #12')
  await expect(model).toContainText(/Live · (4\d|50)m · Warm until/)
  await expect(model.locator('.row', { hasText: 'Messages' })).toContainText('13')
  const commands = model.locator('.running-commands')
  await expect(commands).toContainText('npm run lamp')
  await expect(commands).toContainText('lamp ready')
  await commands.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/chat-info.png' })
  await commands.getByRole('button', { name: 'Stop task' }).click()
  await commands.getByRole('button', { name: 'Confirm stop' }).click()
  await expect(commands).toHaveCount(0, { timeout: 15000 })
})
