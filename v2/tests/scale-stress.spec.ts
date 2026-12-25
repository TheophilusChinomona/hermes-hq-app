import type { Page } from '@playwright/test'
import { expect, Fixture, isolateTestPointer, jasper, test } from './support/fixture'
import {
  deferred,
  instrumentDirectoryMutations,
  instrumentStorageAndJSON,
  percentile,
  seedScaleFixture,
} from './support/perf-fixture'
import { base, installStudio } from './support/studio'

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function openSessions(page: Page, expand: boolean) {
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  const panel = page.getByRole('complementary', { name: 'Sessions', exact: true })
  const main = page.getByRole('main', { name: 'Sessions', exact: true })
  await panel.or(main).waitFor({ state: 'visible' })
  if (expand) {
    if (await panel.isVisible()) await panel.getByRole('button', { name: 'Expand Sessions' }).click()
    await expect(main).toBeVisible()
    return main
  }
  await expect(panel).toBeVisible()
  return panel
}

test('540 sessions and 220 projects across 24 profiles keep frame budget, search and rapid tab switches responsive', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(120_000)
  await isolateTestPointer(app, page)
  seedScaleFixture(server, { profiles: 24, sessions: 540, projects: 220 })
  await page.reload()
  await page.locator('.bot-entry').nth(20).waitFor({ timeout: 30_000 })

  const main = await openSessions(page, true)
  const chatRows = main.locator('.session-conversation')
  await expect.poll(() => chatRows.count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(40)
  const domCount = await main.locator('*').count()
  console.log('HQ_PERF', { metric: 'scale-sessions-dom', chatRows: await chatRows.count(), domCount })
  expect(domCount).toBeLessThan(20_000)

  // Measure frame durations while scrolling the 540-session list.
  const scrollFrames = await main.locator('.directory-list, .work-scroll').first().evaluate(async (el) => {
    const durations: number[] = []
    const steps = 12
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    for (let i = 1; i <= steps; i++) {
      const start = performance.now()
      el.scrollTop = (maxScroll * i) / steps
      await new Promise<void>((done) => requestAnimationFrame(() => done()))
      durations.push(performance.now() - start)
    }
    return durations
  })
  const scrollP95 = percentile(scrollFrames, 95)
  console.log('HQ_PERF', { metric: 'scale-scroll-p95-ms', p95: scrollP95, max: Math.max(...scrollFrames) })
  expect(scrollP95).toBeLessThan(50)

  // Responsive search + stale earlier query must never overwrite newer search results.
  const search = main.getByRole('searchbox').first()
  const baseAnswer = server.answer.bind(server)
  const staleGate = deferred()
  server.answer = (profile, method, params) => {
    if (method === 'session.list' && params.query === 'brief 00') {
      const out = baseAnswer(profile, method, params)
      return staleGate.promise.then(() => out)
    }
    return baseAnswer(profile, method, params)
  }
  try {
    await search.fill('brief 00')
    await delay(220)
    await search.fill('Studio brief 210')
    await expect(main.locator('.directory-list')).toContainText('Studio brief 210', { timeout: 10_000 })
    staleGate.resolve()
    await delay(250)
    await expect(main.locator('.directory-list')).toContainText('Studio brief 210')
    await expect(main.locator('.directory-list')).not.toContainText('Studio brief 001')
  } finally {
    staleGate.resolve()
    server.answer = baseAnswer
  }

  // Projects tab with 220 projects: search latency + rapid tab switching.
  await search.fill('')
  await main.getByRole('button', { name: 'Projects', exact: true }).click()
  const projectRows = main.locator('.project-directory .row')
  await expect.poll(() => projectRows.count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(40)
  const projSearch = main.getByRole('searchbox', { name: 'Search projects' })
  await projSearch.evaluate((input) => {
    input.addEventListener('input', (event) => {
      const start = event.timeStamp
      requestAnimationFrame(() => performance.measure('proj-search-frame', { start }))
    })
  })
  for (const ch of 'Project 14') {
    await page.keyboard.press(ch)
  }
  await projSearch.fill('Project 140')
  await expect(projectRows.filter({ hasText: 'Project 140' })).toHaveCount(1)

  const searchSamples = await page.evaluate(() =>
    performance.getEntriesByName('proj-search-frame').map((e) => e.duration),
  )
  if (searchSamples.length) {
    console.log('HQ_PERF', { metric: 'project-search-p95-ms', p95: percentile(searchSamples, 95) })
    expect(percentile(searchSamples, 95)).toBeLessThan(process.platform === 'win32' ? 150 : 50)
  }

  // Rapid tab cycling between Projects, Chats, and Chat produces no errors or lost drafts.
  await projSearch.fill('')
  for (let i = 0; i < 6; i++) {
    await main.getByRole('button', { name: 'Chats', exact: true }).click()
    await main.getByRole('button', { name: 'Projects', exact: true }).click()
  }
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(page.locator('#composer')).toBeVisible()
})

test('zero localStorage/JSON.parse storm during typing, scrolling and 32-delta/tick streaming with Sessions docked', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(90_000)
  await isolateTestPointer(app, page)
  for (let i = 0; i < 200; i++) {
    const id = 'jasper-storm-' + i
    server.threads.set(id, [{ role: 'assistant', row_id: 1, text: 'Item ' + i }])
    server.titles.set(id, 'Storm note ' + i)
  }
  await jasper(page)
  const panel = await openSessions(page, false)
  const rows = panel.locator('.session-conversation')
  await expect.poll(() => rows.count(), { timeout: 15_000 }).toBeGreaterThan(25)
  // Stream into the saved chat we actually opened. Main chats live under Bots.
  const subject = rows.locator('.session-subject').filter({ hasText: /^Storm note [0-9]+$/ }).first()
  const title = (await subject.textContent())!
  expect(title).toMatch(/^Storm note [0-9]+$/)
  const sid = 'jasper-storm-' + title.slice('Storm note '.length)
  // Bind the click to the same title even if another page of chats arrived.
  await panel.getByText(title, { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText(title)

  const box = page.locator('#composer')
  await box.focus()
  // Allow the one-shot 1500ms boot plugin-update check (pluginUpdates.ts) to settle
  // before asserting zero storage/JSON.parse churn during interactive typing/scroll/streaming.
  await delay(1_800)

  const storage = await instrumentStorageAndJSON(page)
  const dirMutations = await instrumentDirectoryMutations(page, '#session-list .directory-list')
  try {
    // 1. Typing 20 chars must not rescan settings/drafts/session-index or parse JSON per keystroke.
    await storage.snapshot()
    await box.pressSequentially('perfcheck0123456789!', { delay: 15 })
    await expect(box).toHaveValue('perfcheck0123456789!')
    const typed = await storage.snapshot()
    console.log('HQ_PERF', { metric: 'typing-storage', ...typed })
    expect(typed.settingsReads).toBe(0)
    expect(typed.settingsWrites).toBe(0)
    expect(typed.draftReads).toBe(0)
    expect(typed.sessionIndexReads).toBe(0)
    expect(typed.sessionIndexWrites).toBe(0)
    expect(typed.jsonParse).toBe(0)
    // Synchronous setDraft() guarantees zero draft loss on BrowserWindow.close()/crash
    // (1 write per keystroke for 20 chars, zero settings/session-index/draft reads, zero JSON.parse).
    expect(typed.draftWrites).toBeGreaterThanOrEqual(1)
    expect(typed.draftWrites).toBeLessThanOrEqual(20)
    await delay(100)
    const flushed = await storage.snapshot()
    expect(flushed.draftWrites).toBe(0)
    expect(flushed.settingsReads).toBe(0)
    expect(flushed.settingsWrites).toBe(0)
    expect(flushed.jsonParse).toBe(0)

    // 2. Scrolling docked Sessions and chat transcript causes zero storage/JSON.parse activity.
    await panel.locator('.directory-list').evaluate(async (el) => {
      for (let i = 1; i <= 10; i++) {
        el.scrollTop = ((el.scrollHeight - el.clientHeight) * i) / 10
        await new Promise<void>((done) => requestAnimationFrame(() => done()))
      }
    })
    await page.getByRole('log', { name: 'Messages' }).evaluate(async (el) => {
      for (let i = 1; i <= 6; i++) {
        el.scrollTop = ((el.scrollHeight - el.clientHeight) * (6 - i)) / 6
        await new Promise<void>((done) => requestAnimationFrame(() => done()))
      }
    })
    const scrolled = await storage.snapshot()
    expect(scrolled.getItem).toBe(0)
    expect(scrolled.setItem).toBe(0)
    expect(scrolled.jsonParse).toBe(0)

    // 3. Active 32-delta/tick streaming leaves docked #session-list completely unmutated
    //    and triggers zero localStorage/JSON.parse churn.
    server.send('jasper', sid, 'message.start', {}, 'dock-stream')
    let source = 'Stream '
    server.send('jasper', sid, 'message.delta', { segment: 1, offset: 0, text: source }, 'dock-stream')
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    await delay(120)

    // Clear baseline after message.start committed the Working indicator.
    await storage.snapshot()
    await dirMutations.snapshot()

    for (let tick = 0; tick < 8; tick++) {
      for (let i = 0; i < 32; i++) {
        const chunk = `${tick}.${i} `
        const overlap = i % 5 ? 0 : 2
        const offset = source.length - overlap
        server.send('jasper', sid, 'message.delta', {
          segment: 1,
          offset,
          text: source.slice(offset) + chunk,
        }, 'dock-stream')
        source += chunk
      }
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())))
    }
    const duringStreamStorage = await storage.snapshot()
    const duringStreamMutations = await dirMutations.snapshot()
    console.log('HQ_PERF', {
      metric: 'stream-isolation',
      mutations: duringStreamMutations,
      storage: {
        getItem: duringStreamStorage.getItem,
        setItem: duringStreamStorage.setItem,
        jsonParse: duringStreamStorage.jsonParse,
        ...(duringStreamStorage.jsonParse > 0 ? { jsonParseStacks: duringStreamStorage.jsonParseStacks } : {}),
      },
    })
    expect(duringStreamStorage.settingsReads).toBe(0)
    expect(duringStreamStorage.settingsWrites).toBe(0)
    expect(duringStreamStorage.draftReads).toBe(0)
    expect(duringStreamStorage.draftWrites).toBe(0)
    expect(duringStreamStorage.sessionIndexReads).toBe(0)
    expect(duringStreamStorage.sessionIndexWrites).toBe(0)
    expect(
      duringStreamStorage.jsonParse,
      `JSON.parse during streaming: ${JSON.stringify(duringStreamStorage.jsonParseStacks)}`,
    ).toBe(0)
    expect(
      duringStreamMutations.total,
      `directory rows mutated during streaming: ${JSON.stringify(duringStreamMutations.sampleTargets)}`,
    ).toBe(0)

    server.send('jasper', sid, 'message.complete', { status: 'completed', text: source }, 'dock-stream')
    await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
    await expect(page.locator('.chat .assistant .bubble').last()).toHaveText(source.trim())
  } finally {
    await dirMutations.disconnect()
    await storage.restore()
  }
})

test('rapid gateway switching isolates rows and drafts with bounded DOM and listener counts', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(120_000)
  const studio = new Fixture()
  try {
    server.titles.set('jasper-local-only', 'Local studio memo')
    server.threads.set('jasper-local-only', [{ role: 'assistant', row_id: 1, text: 'Local memo body' }])
    studio.titles.set('jasper-remote-only', 'Remote studio memo')
    studio.threads.set('jasper-remote-only', [{ role: 'assistant', row_id: 1, text: 'Remote memo body' }])

    await installStudio(app, studio)
    await app.evaluate(() => {
      Reflect.set(globalThis, 'studioAttempts', 1)
    })
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)

    const localSessions = await openSessions(page, false)
    const remoteSessions = await openSessions(remote, false)
    await expect(localSessions).toContainText('Local studio memo')
    await expect(remoteSessions).toContainText('Remote studio memo')
    await localSessions.locator('.session-conversation').filter({ hasText: 'Jasper' }).first().click()
    await remoteSessions.locator('.session-conversation').filter({ hasText: 'Jasper' }).first().click()
    await page.locator('#composer').fill('Local draft stays here')
    await remote.locator('#composer').fill('Remote draft stays here')

    const account = await remote.evaluate(() => window.hq.call('gatewayList', undefined))
    const cdp = await page.context().newCDPSession(page)
    const samples: { round: number; nodes: number; jsEventListeners: number }[] = []
    try {
      for (let round = 0; round < 6; round++) {
        await page.evaluate((id) => window.hq.call('gatewayUse', { id }), account.active)
        await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
        await expect(localSessions).not.toContainText('Remote studio memo')
        await expect(remoteSessions).not.toContainText('Local studio memo')
        if (round === 0 || round === 5) {
          await cdp.send('HeapProfiler.collectGarbage')
          const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
          samples.push({ round, nodes, jsEventListeners })
        }
      }
      await expect(page.locator('#composer')).toHaveValue('Local draft stays here')
      await expect(remote.locator('#composer')).toHaveValue('Remote draft stays here')
      expect(samples[1].nodes - samples[0].nodes).toBeLessThan(800)
      expect(samples[1].jsEventListeners - samples[0].jsEventListeners).toBeLessThan(120)
    } finally {
      await cdp.detach()
    }
    await remote.close()
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
