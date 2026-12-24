import { expect, jasper, test } from './support/fixture'

const sid = 'jasper-main'
test('a server card shows what it runs and says what approving does', async ({ hq: { page, server } }, info) => {
  const answers: unknown[] = []
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'connection.respond') return answer(profile, method, params)
    answers.push(params.result)
    return { status: 'ok', settled: false }
  }
  let op = 0
  let seq = 0
  const base = { name: 'notes', display: 'Notes', kind: 'mcp', state: 'pending' }
  const push = (type: 'request' | 'update', target: Record<string, unknown>, more = {}) =>
    server.send('jasper', sid, 'connection.' + type, {
      op_id: 'op-' + (type === 'request' ? ++op : op), seq: ++seq, deadline_at: Date.now() / 1000 + 600, timeout_seconds: 600,
      targets: [{ ...base, ...target }], settled: false, owner: { type: 'session', session_id: sid }, ...more,
    })
  await jasper(page)
  const card = page.getByRole('group', { name: 'Connection request' })
  push('request', {
    action: 'install', update: true,
    launch: { kind: 'stdio', target: 'node server.js --folder /Users/me/notes', previous_target: 'node old.js', cwd: '/Users/me', env: ['NOTES_KEY'] },
  })
  await expect(card).toContainText('Update Notes')
  await expect(card).toContainText('Runs a command on the Hermes computer')
  for (const text of ['node server.js --folder /Users/me/notes', 'node old.js', '/Users/me', 'NOTES_KEY'])
    await expect(card.getByText(text, { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('update.png'), scale: 'css' })
  await card.getByRole('button', { name: 'Update', exact: true }).click()
  await expect.poll(() => answers).toEqual([{ targets: [{ name: 'notes', status: 'approved' }] }])
  await expect(card).toContainText('Updating Notes…')
  push('update', { action: 'install', update: true, state: 'connected' }, { settled: true })
  await expect(card).toHaveCount(0)

  push('request', { action: 'remove' })
  await card.getByRole('button', { name: 'Remove', exact: true }).click()
  push('update', { action: 'remove', state: 'connected' })
  await expect(card).toContainText('Notes removed')
  push('update', { action: 'remove', state: 'connected' }, { settled: true })
  await expect(card).toHaveCount(0)
  // Only the update left Notes connected.
  await expect(page.getByText('Notes connected', { exact: true })).toHaveCount(1)
})
