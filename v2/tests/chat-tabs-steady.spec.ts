import { test, expect, jasper, type Fixture } from './support/fixture'

function seed(server: Fixture) {
  for (const [id, title] of [['jasper-paper', 'Paper stock'], ['jasper-ink', 'Ink samples'], ['jasper-board', 'Linen board']]) {
    server.threads.set(id, [{ role: 'assistant', text: 'A fictional note.', row_id: 1 }])
    server.titles.set(id, title)
  }
}
// Hold list replies the way a busy or distant gateway does.
function slowLists(server: Fixture, wait: (params: Record<string, any>) => number) {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const ms = method === 'session.list' && params.picker ? wait(params) : 0
    return ms ? new Promise(done => setTimeout(() => done(answer(profile, method, params)), ms)) : answer(profile, method, params)
  }
}
const changed = (server: Fixture) => server.send('jasper', 'jasper-main', 'sessions.changed', {})

test('extra chats stay in place while a slow gateway refreshes its list', async ({ hq: { page, server } }) => {
  seed(server)
  await jasper(page)
  const tabs = page.locator('.chat-tabs .chat-track button')
  await expect(tabs).toHaveCount(3)
  const before = await tabs.allTextContents()
  let held = 0
  slowLists(server, () => { held++; return 1500 })
  await page.evaluate(() => {
    const seen = (window as any).tabCounts = [] as number[]
    const tick = () => { seen.push(document.querySelectorAll('.chat-tabs .chat-track button').length); requestAnimationFrame(tick) }
    tick()
  })
  for (let i = 0; i < 3; i++) {
    changed(server)
    // An unrelated repaint must not expose the refresh.
    server.complete('jasper', 'Note ' + i)
    await page.waitForTimeout(500)
  }
  await expect.poll(() => held).toBeGreaterThan(0)
  await page.waitForTimeout(3500)
  expect(await page.evaluate(() => Math.min(...(window as any).tabCounts))).toBe(3)
  expect(await tabs.allTextContents()).toEqual(before)
})

test('saved chats show without waiting for the slower live list', async ({ hq: { page, server } }) => {
  seed(server)
  slowLists(server, p => p.scope === 'live' ? 6000 : 0)
  await jasper(page)
  await expect(page.locator('.chat-tabs .chat-track button')).toHaveCount(3, { timeout: 3000 })
})

test('chats under Bots show saved rows first and stay through a failed refresh', async ({ hq: { page, server } }) => {
  seed(server)
  let fail = false, failures = 0
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'session.list' && params.picker) {
      if (fail) { failures++; throw Error('Session service unavailable') }
      if (params.scope === 'live') return new Promise(done => setTimeout(() => done(answer(profile, method, params)), 6000))
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  await page.getByTitle('Jasper', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Chats under Jasper', exact: true }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'Pinned + 3 recent', exact: true }).press('Enter')
  const rows = page.getByRole('group', { name: 'Chats under Jasper' }).getByRole('button')
  await expect(rows.first()).toBeVisible({ timeout: 4000 })
  const count = await rows.count()
  fail = true
  changed(server)
  await expect.poll(() => failures).toBeGreaterThan(0)
  await expect(rows).toHaveCount(count)
})

test('a new saved chat can arrive while the first live list is still pending', async ({ hq: { page, server } }) => {
  seed(server)
  let release!: () => void
  const gate = new Promise<void>(done => { release = done })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (profile === 'jasper' && method === 'session.list' && params.picker && params.scope === 'live')
      return gate.then(() => answer(profile, method, params))
    return answer(profile, method, params)
  }
  try {
    await jasper(page)
    const tabs = page.locator('.chat-tabs .chat-track button')
    await expect(tabs).toHaveCount(3)
    server.threads.set('jasper-latest', [{ role: 'assistant', text: 'A second fictional note.', row_id: 1 }])
    server.titles.set('jasper-latest', 'New proof')
    changed(server)
    await expect(tabs).toHaveCount(4)
  } finally { release() }
})

test('another Bot shows its verified preview before the full transcript arrives', async ({ hq: { page, server } }) => {
  await jasper(page)
  await page.evaluate(() => window.hq.call('preview', { profile: 'atlas' }))
  let release!: () => void
  const gate = new Promise<void>(done => { release = done })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (profile === 'atlas' && method === 'session.transcript' && params.limit === 90)
      return gate.then(() => answer(profile, method, params))
    return answer(profile, method, params)
  }
  const message = page.locator('.chat .message').filter({ hasText: 'The next release is ready to review.' })
  try {
    await page.getByTitle('Atlas', { exact: true }).click()
    await expect(message).toHaveAttribute('aria-busy', 'true')
  } finally { release() }
  await expect(message).toBeVisible()
  await expect(message).not.toHaveAttribute('aria-busy', 'true')
})
