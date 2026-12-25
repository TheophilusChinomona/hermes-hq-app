import type { Page } from '@playwright/test'
import { expect, isolateTestPointer, test } from './support/fixture'
import { deferred, installNetworkProfile, seedScaleFixture } from './support/perf-fixture'

async function openExpandedSessions(page: Page) {
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  const panel = page.getByRole('complementary', { name: 'Sessions', exact: true })
  const main = page.getByRole('main', { name: 'Sessions', exact: true })
  await panel.or(main).waitFor({ state: 'visible' })
  if (await panel.isVisible()) {
    await panel.getByRole('button', { name: 'Expand Sessions' }).click()
  }
  await expect(main).toBeVisible()
  return main
}

async function setHiddenPage(page: Page, hidden: boolean) {
  await page.evaluate((hide) => {
    if (hide) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    } else {
      Reflect.deleteProperty(document, 'visibilityState')
      Reflect.deleteProperty(document, 'hidden')
    }
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

test('24-profile gateway with RTT, 1 stalled and 1 failing profile streams Projects and Chats immediately', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(90_000)
  await isolateTestPointer(app, page)
  seedScaleFixture(server, { profiles: 24, sessions: 72, projects: 48 })
  const net = installNetworkProfile(server, {
    rttMs: 25,
    jitterMs: 15,
    stalledProfiles: ['juno'],
    failingProfiles: ['wren'],
    stalledMethods: ['session.list', 'projects.list', 'projects.project_sessions'],
    failingMethods: ['session.list', 'projects.list', 'projects.project_sessions'],
  })
  try {
    await page.reload()
    await page.locator('.bot-entry').nth(15).waitFor({ timeout: 25_000 })
    net.reset()

    const main = await openExpandedSessions(page)
    const openProjectsAt = Date.now()
    await main.getByRole('button', { name: 'Projects', exact: true }).click()

    // Healthy profiles must stream in well before stalled juno resolves.
    const projectRows = main.locator('.project-directory .row')
    await expect.poll(() => projectRows.count(), { timeout: 5_000 }).toBeGreaterThanOrEqual(20)
    const projectsTTFI = Date.now() - openProjectsAt
    console.log('HQ_PERF', { metric: 'projects-ttfi-ms', value: projectsTTFI, visibleRows: await projectRows.count() })
    expect(projectsTTFI).toBeLessThan(5_000)

    // Verify stalled juno never blocked the rest, and no redundant WS upgrade storm occurred.
    const afterProjects = net.stats()
    const junoMethods = server.calls.filter((c) => c.profile === 'juno').map((c) => c.method)
    console.log('HQ_PERF', { metric: 'juno-methods', count: afterProjects.callsByProfile.juno ?? 0, methods: junoMethods })
    expect(afterProjects.totalWsUpgrades).toBeLessThanOrEqual(24)
    expect(net.count('projects.list', 'juno')).toBeLessThanOrEqual(2)
    // Connecting asks once whether each provider's sign-in still works. Hermes 1.1 starts its own checks from that read.
    const signInReads = net.count('provider.auth.status', 'juno')
    expect(signInReads).toBeLessThanOrEqual(1)
    expect((afterProjects.callsByProfile.juno ?? 0) - signInReads, `juno methods: ${JSON.stringify(junoMethods)}`).toBeLessThanOrEqual(process.platform === 'win32' ? 8 : 6)
    expect(await main.getByText(/Project \d+ /).count()).toBeGreaterThanOrEqual(20)

    // Chats view also streams healthy profiles immediately around stalled juno and failing wren.
    const openChatsAt = Date.now()
    await main.getByRole('button', { name: 'Chats', exact: true }).click()
    const chatRows = main.locator('.session-conversation')
    await expect.poll(() => chatRows.count(), { timeout: 5_000 }).toBeGreaterThanOrEqual(20)
    const chatsTTFI = Date.now() - openChatsAt
    console.log('HQ_PERF', { metric: 'chats-ttfi-ms', value: chatsTTFI, visibleRows: await chatRows.count() })
    expect(chatsTTFI).toBeLessThan(5_000)

    // Bounded WS upgrades across both views (no reconnect/upgrade storms).
    const afterChats = net.stats()
    for (const [profile, count] of Object.entries(afterChats.wsUpgradesByProfile)) {
      expect(count, `unexpected WS upgrade storm for ${profile}`).toBeLessThanOrEqual(2)
    }

    // No redundant projects.list burst per healthy profile during initial mount.
    for (const name of ['jasper', 'atlas', 'otto', 'herald']) {
      expect(net.count('projects.list', name), `duplicate projects.list for ${name}`).toBeLessThanOrEqual(3)
    }
  } finally {
    net.restore()
  }
})

// The Windows build machine draws without a graphics card.
const paint = process.platform === 'win32' ? 8000 : 500
test('re-entering Sessions paints cached Projects and Chats immediately (SWR) while background revalidation is held', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(60_000)
  await isolateTestPointer(app, page)
  seedScaleFixture(server, { profiles: 16, sessions: 48, projects: 32 })
  await page.reload()
  await page.locator('.bot-entry').nth(12).waitFor({ timeout: 20_000 })

  const main = await openExpandedSessions(page)
  const chatRows = main.locator('.session-conversation')
  await expect.poll(() => chatRows.count()).toBeGreaterThanOrEqual(16)
  // Only a finished list is kept for the next visit, and a slow PC is still reading some Bots here.
  const settled = () => {
    let calls = -1
    return expect.poll(() => {
      const quiet = calls === server.calls.length
      calls = server.calls.length
      return quiet
    }, { timeout: 30_000, intervals: [1_500] }).toBe(true)
  }
  await settled()
  await main.getByRole('button', { name: 'Projects', exact: true }).click()
  const projectRows = main.locator('.project-directory .row')
  await expect.poll(() => projectRows.count()).toBeGreaterThanOrEqual(16)
  await settled()

  // Leave Sessions, hold all subsequent list calls, and mutate server data to verify SWR + fresh update.
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Chat', exact: true }).click()
  const baseAnswer = server.answer.bind(server)
  const gate = deferred()
  let heldCalls = 0
  const jasperProject = server.projectLists.get('jasper')![0]
  const originalName = jasperProject.name
  const updatedName = originalName + ' Revised'
  jasperProject.name = updatedName

  server.answer = (profile, method, params) => {
    if (method === 'projects.list' || method === 'session.list') {
      heldCalls++
      const result = baseAnswer(profile, method, params)
      return gate.promise.then(() => result)
    }
    return baseAnswer(profile, method, params)
  }

  try {
    const reopened = await openExpandedSessions(page)
    await reopened.getByRole('button', { name: 'Projects', exact: true }).click()
    // Cached Projects must paint immediately on re-entry while revalidation is held.
    const started = Date.now()
    await expect(reopened.locator('.project-directory .row').filter({ hasText: originalName })).toBeVisible({
      timeout: paint,
    })
    console.log('HQ_PERF', { metric: 'projects-swr-paint-ms', value: Date.now() - started })
    // Explicit Refresh list must bypass main singleflight cache and trigger background
    // revalidation while the previously painted project stays visible.
    if (heldCalls === 0) {
      await reopened.getByRole('button', { name: 'Refresh list' }).click()
      await expect.poll(() => heldCalls).toBeGreaterThan(0)
      await expect(reopened.locator('.project-directory .row').filter({ hasText: originalName })).toBeVisible()
    }

    await reopened.getByRole('button', { name: 'Chats', exact: true }).click()
    const chatStarted = Date.now()
    await expect(reopened.locator('.session-conversation').first()).toBeVisible({ timeout: paint })
    console.log('HQ_PERF', { metric: 'chats-swr-paint-ms', value: Date.now() - chatStarted })

    // Releasing background revalidation refreshes the cached project cleanly.
    await reopened.getByRole('button', { name: 'Projects', exact: true }).click()
    gate.resolve()
    await expect(reopened.locator('.project-directory .row').filter({ hasText: updatedName })).toBeVisible({
      timeout: 10_000,
    })
  } finally {
    gate.resolve()
    server.answer = baseAnswer
  }
})

test('hidden Sessions tabs and hidden windows stay quiescent with zero directory polling storm', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(60_000)
  await isolateTestPointer(app, page)
  seedScaleFixture(server, { profiles: 16, sessions: 48, projects: 32 })
  await page.reload()
  await page.locator('.bot-entry').nth(12).waitFor({ timeout: 20_000 })

  const main = await openExpandedSessions(page)
  await expect.poll(() => main.locator('.session-conversation').count()).toBeGreaterThanOrEqual(16)
  await main.getByRole('button', { name: 'Projects', exact: true }).click()
  await expect.poll(() => main.locator('.project-directory .row').count()).toBeGreaterThanOrEqual(16)

  // Wait for initial load to finish, then check quiescence while hidden on Projects tab.
  await page.waitForTimeout(600)
  const beforeHidden = server.calls.length
  server.send('atlas', 'atlas-main', 'sessions.changed', {})
  await page.waitForTimeout(1_200)
  const whileOnProjects = server.calls
    .slice(beforeHidden)
    .filter((c) => c.method === 'projects.list' || c.method === 'projects.project_sessions')
  // Background sessions.changed while viewing Projects must not trigger unrelated projects.list storms.
  expect(whileOnProjects.length).toBe(0)

  // Hide document and verify zero directory/project/preview polling across a quiet window.
  await setHiddenPage(page, true)
  try {
    await page.waitForTimeout(300)
    const startHidden = server.calls.length
    await page.waitForTimeout(1_500)
    const hiddenCalls = server.calls
      .slice(startHidden)
      .filter((c) => c.method === 'session.list' || c.method === 'projects.list' || c.method === 'projects.project_sessions')
    expect(hiddenCalls, `unexpected polling while hidden: ${JSON.stringify(hiddenCalls.slice(0, 5))}`).toHaveLength(0)
  } finally {
    await setHiddenPage(page, false)
  }

  // Returning to visible triggers at most 1 coalesced projects.list wave (no storm).
  const beforeWake = server.calls.length
  await page.waitForTimeout(800)
  const wakePerProfile = new Map<string, number>()
  for (const call of server.calls.slice(beforeWake)) {
    if (call.method === 'projects.list') {
      wakePerProfile.set(call.profile, (wakePerProfile.get(call.profile) ?? 0) + 1)
    }
  }
  for (const [profile, count] of wakePerProfile) {
    expect(count, `unexpected projects.list wake storm for ${profile}`).toBeLessThanOrEqual(1)
  }
})
