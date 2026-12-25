import { test, expect, jasper } from './support/fixture'

// A real renderer, main process and fictional gateway. The history page can
// lag the accepted admission while tool/interim events are already streaming.
test('accepted identical requests stay above their replies through a slow page, gap reload and wake', async ({ hq: { page, server, app } }) => {
  await jasper(page)
  await page.clock.install()
  const sid = 'jasper-main'
  const answer = server.answer.bind(server)
  const held: (() => void)[] = []
  let delay = false
  let count = 0
  server.answer = (profile, method, params) => {
    if (method === 'prompt.submit') {
      const run = 'retained-' + ++count
      server.active.set(sid, run)
      server.send(profile, sid, 'message.start', {}, run)
      server.send(profile, sid, 'tool.start', { tool_id: 'check-' + count, name: 'terminal', args: { command: 'printf sample' } }, run)
      server.send(profile, sid, 'message.interim', { text: 'Checking sample ' + count }, run)
      return { status: 'started', admission_id: run, execution_generation: 1, ref: { session_id: sid, profile_id: profile } }
    }
    const result = answer(profile, method, params)
    if (delay && method === 'session.transcript')
      return new Promise(resolve => held.push(() => resolve(result)))
    return result
  }
  for (let i = 1; i <= 2; i++) {
    await page.getByRole('textbox', { name: 'Prompt' }).fill('hold sample')
    await page.getByRole('textbox', { name: 'Prompt' }).press('Enter')
    await expect(page.locator('.user .bubble').filter({ hasText: /^hold sample$/ })).toHaveCount(i)
    await expect(page.locator('.chat')).toContainText('Checking sample ' + i)
    delay = true
    server.send('jasper', sid, 'session.replay_gap', {})
    await expect.poll(() => held.length).toBeGreaterThan(0)
    await expect(page.locator('.user .bubble').filter({ hasText: /^hold sample$/ })).toHaveCount(i)
    delay = false
    held.splice(0).forEach(release => release())
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await expect(page.locator('.user .bubble').filter({ hasText: /^hold sample$/ })).toHaveCount(i)
    if (i === 1) {
      await expect.poll(async () => page.evaluate(async () => {
        const shelf = await window.hq.call('recentChats', undefined)
        return !!shelf?.chats.some(chat => chat.sid === 'jasper-main' && chat.rows.some(row => row.text === 'hold sample' && row.sent))
      })).toBe(true)
      await page.reload()
      await expect(page.locator('.chat-title')).toContainText('Jasper')
      await expect(page.locator('.user .bubble').filter({ hasText: /^hold sample$/ })).toHaveCount(1)
    }
    // Settle without persisting to emulate the same delayed storage frontier.
    server.send('jasper', sid, 'message.complete', { text: 'Checked sample ' + i, status: 'completed' })
    server.active.delete(sid)
    await expect(page.getByRole('button', { name: 'Stop reply', exact: true })).toHaveCount(0)
  }
  await page.clock.fastForward(5 * 60_000 + 1)
  await expect(page.getByRole('status').filter({ hasText: 'History not confirmed' })).toHaveCount(2)
  const list = server.threads.get(sid)!
  for (let i = 1; i <= 2; i++) {
    list.push({ role: 'user', row_id: list.length + 1, text: 'hold sample', content: 'hold sample',
      admission_id: 'retained-' + i, timestamp: Date.now() / 1000 })
    list.push({ role: 'assistant', row_id: list.length + 1, text: 'Checked sample ' + i, content: 'Checked sample ' + i,
      admission_id: 'retained-' + i, timestamp: Date.now() / 1000 })
  }
  server.send('jasper', sid, 'session.replay_gap', {})
  await expect(page.getByRole('status').filter({ hasText: 'History not confirmed' })).toHaveCount(0)
  await expect(page.locator('.user .bubble').filter({ hasText: /^hold sample$/ })).toHaveCount(2)
  const text = await page.locator('.chat .message').allTextContents()
  const own = text.filter(value => value.includes('hold sample') || value.includes('Checked sample'))
  expect(own).toHaveLength(4)
  expect(own[0]).toContain('hold sample')
  expect(own[1]).toContain('Checked sample 1')
  expect(own[2]).toContain('hold sample')
  expect(own[3]).toContain('Checked sample 2')
})
