import { expect, Fixture, jasper, test } from './support/fixture'
import { button, card, favorites, item, seed } from './support/favorites'
import { base, installStudio } from './support/studio'

test.skip(process.platform !== 'darwin', 'All Gateways Together belongs to the Mac title bar')

const approval = (command: string, extra: Record<string, unknown> = {}) => ({
  kind: 'approval',
  prompt_id: 'proof',
  description: command,
  command,
  choices: ['once', 'session', 'always', 'deny'],
  execution_generation: 1,
  ...extra,
})
const answers = (server: Fixture, method = 'approval.respond') =>
  server.calls.filter((c) => c.method === method).map((c) => [c.profile, c.params.session_id, c.params.prompt_id, c.params.choice ?? c.params.answer])

test('the Approvals card answers each gateway’s own request, also with the same Bot and request id', async ({
  hq: { app, page, server, resize },
}, info) => {
  test.setTimeout(150_000)
  const studio = new Fixture()
  const waits = (on: Fixture, sid: string, request: Record<string, unknown>) => {
    on.liveSessions.add(sid)
    on.pendingQuestions.set(sid, request)
  }
  waits(server, 'jasper-main', approval('mv notes archive'))
  waits(studio, 'jasper-main', approval('rm old covers'))
  try {
    await installStudio(app, studio)
    await app.evaluate(() => Object.assign(globalThis, { studioAttempts: 1 }))
    await resize(1360, 900)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await page.bringToFront()
    await seed(page, [item('approvals', 'Decisions', { bot: undefined, size: 'extra-large' })])
    const decisions = card(page, 'Decisions')
    const here = decisions.getByRole('region', { name: 'Local Hermes · Jasper', exact: true })
    const there = decisions.getByRole('region', { name: 'Studio · Jasper', exact: true })
    await expect(here).toContainText('mv notes archive')
    await expect(there).toContainText('rm old covers', { timeout: 20_000 })
    await expect(decisions).toContainText('2 waiting')
    expect([...answers(server), ...answers(studio)]).toEqual([])
    await expect(button(there, 'Allow once')).toBeEnabled()
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: info.outputPath('light.png'), scale: 'css' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: info.outputPath('dark.png'), scale: 'css' })
    await page.emulateMedia({ colorScheme: 'light' })

    // A standing rule asks first, in the same words as the chat.
    await button(there, 'Always allow').click()
    const confirm = page.getByRole('dialog', { name: 'Always Allow This Command?' })
    await expect(confirm).toContainText('rm old covers')
    await expect(confirm).toContainText('Studio · Jasper won’t ask again')
    await page.screenshot({ path: info.outputPath('always.png'), scale: 'css' })
    await button(confirm, 'Cancel').click()
    expect(answers(studio)).toEqual([])
    await button(there, 'Always allow').click()
    await button(confirm, 'Always Allow').click()
    await expect.poll(() => answers(studio)).toEqual([['jasper', 'jasper-main', 'proof', 'always']])
    expect(answers(server)).toEqual([])
    await expect(there).toHaveCount(0)
    await expect(here).toBeVisible()

    // A question there, answered here.
    const ask = { prompt_id: 'color', reason: 'The proof needs a cover.', question: 'Which color?', choices: ['Blue', 'Green'] }
    waits(studio, 'jasper-main', { ...ask, kind: 'clarify', execution_generation: 1 })
    await button(favorites(page), 'Refresh cards').click()
    await expect(there).toContainText('Which color?', { timeout: 25_000 })
    await there.getByRole('button', { name: 'Green', exact: true }).click()
    await button(there, 'Submit').click()
    await expect.poll(() => answers(studio, 'clarify.respond')).toEqual([['jasper', 'jasper-main', 'color', 'Green']])
    expect(answers(server, 'clarify.respond')).toEqual([])
    await expect(there).toHaveCount(0)

    // The request changed since it was drawn. The new one is not answered instead.
    waits(studio, 'jasper-main', approval('tidy covers', { prompt_id: 'next' }))
    await button(favorites(page), 'Refresh cards').click()
    await expect(button(there, 'Allow once')).toBeEnabled({ timeout: 25_000 })
    waits(studio, 'jasper-main', approval('tidy everything', { prompt_id: 'next' }))
    await button(there, 'Allow once').click()
    await expect(page.getByText('This request changed or is no longer available. Open chat to review it.')).toBeVisible()
    await expect(there).toContainText('tidy everything')
    expect(answers(studio)).toHaveLength(1)

    // Read-only: the request stays readable, without a way to answer.
    await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await expect(there).toContainText('This gateway is read-only.')
    await expect(there).toContainText('tidy everything')
    await expect(button(there, 'Allow once')).toHaveCount(0)
    await expect(button(there, 'Deny')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('read-only.png'), scale: 'css' })
    await button(here, 'Deny').click()
    await expect.poll(() => answers(server)).toEqual([['jasper', 'jasper-main', 'proof', 'deny']])
    expect(answers(studio)).toHaveLength(1)

    // This window's own lock stops every answer from it, and the row says so.
    await page.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await expect(there).toContainText('This window is read-only. Open Gateways to allow changes.')
    await expect(button(there, 'Allow once')).toHaveCount(0)
    expect(answers(studio)).toHaveLength(1)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('requests Hermes sends as server requests keep a half-written answer and are answered once', async ({
  hq: { app, page, resize },
}, info) => {
  test.setTimeout(150_000)
  const studio = new Fixture()
  const replies: { id: string; result?: unknown; error?: unknown }[] = []
  studio.gateway.on('connection', (ws) => ws.on('message', (data) => {
    const frame = JSON.parse(String(data))
    if (frame.method || !String(frame.id).startsWith('server-')) return
    replies.push(frame)
    for (const [sid, open] of studio.openRequests) studio.openRequests.set(sid, open.filter((r) => r.id !== frame.id))
  }))
  const session_id = 'jasper-main'
  const ask = (id: string, method: string, params: Record<string, unknown>) => {
    studio.liveSessions.add(session_id)
    studio.openRequests.set(session_id, [{ id, method, params: { session_id, ...params } }])
  }
  ask('server-1', 'clarify', { questions: [
    { qid: 'cover', question: 'Which cover?', choices: ['Blue', 'Green'] },
    { qid: 'title', question: 'Which title?', choices: [] },
  ] })
  try {
    await installStudio(app, studio)
    await app.evaluate(() => Object.assign(globalThis, { studioAttempts: 1 }))
    await resize(1360, 900)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await page.bringToFront()
    await seed(page, [item('approvals', 'Decisions', { bot: undefined, size: 'extra-large' })])
    const there = card(page, 'Decisions').getByRole('region', { name: 'Studio · Jasper', exact: true })
    await expect(there).toContainText('Which title?', { timeout: 25_000 })
    await there.getByRole('button', { name: 'Green', exact: true }).click()
    const title = there.getByRole('textbox', { name: 'Which title?' })
    await title.fill('Quiet rooms')
    // Three more reads deliver the same request again.
    for (let i = 0; i < 3; i++) {
      const before = studio.calls.filter((c) => c.method === 'session.resume').length
      await page.waitForTimeout(4200)
      await button(favorites(page), 'Refresh cards').click()
      await expect.poll(() => studio.calls.filter((c) => c.method === 'session.resume').length).toBeGreaterThan(before)
    }
    await expect(title).toHaveValue('Quiet rooms')
    await expect(there.getByRole('button', { name: 'Green', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: info.outputPath('parts.png'), scale: 'css' })
    await button(there, 'Submit').click()
    await expect.poll(() => replies.map((r) => [r.id, r.result])).toEqual([
      ['server-1', { answers: { cover: 'Green', title: 'Quiet rooms' } }],
    ])
    await expect(there).toHaveCount(0)

    ask('server-2', 'approval', {
      request_id: 'approval-2', kind: 'access', path: '/Users/me/covers', access: 'read', execution_generation: 1,
      description: 'Read the covers', choices: ['once', 'always', 'deny'],
    })
    await button(favorites(page), 'Refresh cards').click()
    await expect(button(there, 'Allow once')).toBeEnabled({ timeout: 25_000 })
    await button(there, 'Always allow').click()
    const confirm = page.getByRole('dialog', { name: 'Always Allow Folder Access?' })
    await expect(confirm).toContainText('Studio · Jasper will always have read-only access')
    await button(confirm, 'Cancel').click()
    await button(there, 'Allow once').click()
    await expect.poll(() => replies.slice(1).map((r) => [r.id, r.result])).toEqual([['server-2', { choice: 'once' }]])
    await expect(there).toHaveCount(0)
    expect(replies).toHaveLength(2)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
