import { gateway, openStudio } from './support/open-claw'
import { test, expect, isolateTestPointer, jasper, type Fixture } from './support/fixture'

test.use({ visualReferences: true })

function usageCatalog(server: Fixture, extra = false) {
  const answer = server.answer.bind(server)
  const google = { slug: 'google-ai-ultra', name: 'Google AI Ultra plan' }
  const policy = {
    on_demand: true,
    display_mode: 'persistent',
    precision: 1,
    summary_label: 'Monthly allowance',
  }
  const resets_at = new Date(Date.now() + 86_400_000).toISOString()
  const monthly = { label: 'Monthly allowance', used_percent: 25.4, resets_at }
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    // The on-demand read supplies usage only. The catalog supplies the other providers.
    if (params.picker_usage) {
      const model_shares = [
        { model_id: 'gemini-4-carbon', percent: 60 },
        { model_id: 'gemini-4-neon', percent: 40 },
      ]
      return {
        providers: [{ ...google, models: [], usage: { ...policy, windows: [monthly], model_shares } }],
      }
    }
    return {
      providers: [
        ...(extra ? ['Studio', 'Team'].map((name) => ({
          slug: name.toLowerCase(), name, models: ['demo'], usage: { windows: [monthly] },
        })) : []),
        { ...google, authenticated: true, models: ['gemini-4-carbon', 'gemini-4-neon'], usage: policy },
        {
          slug: 'openai-codex',
          name: 'OpenAI Codex',
          authenticated: true,
          models: ['gpt-6'],
          usage: {
            windows: [
              { label: 'Current session', used_percent: 20 },
              { label: 'Weekly', used_percent: 92 },
            ],
          },
        },
      ],
    }
  }
  return monthly
}

test('provider rings preview without taking focus and stay open on click for the selected Bot', async ({
  hq: { app, page, server, resize },
}) => {
  await isolateTestPointer(app, page)
  // Only this test keeps a mouse preview open across several assertions. On
  // macOS a desktop mouseLeave can arrive at the physical cursor position
  // even for an ignored window. CDP still drives ordinary moves between the
  // ring, bridge, panel and composer, including hover dismissal below.
  const host=await app.browserWindow(page)
  try{await host.evaluate(win=>{win.webContents.on('before-mouse-event',(event:{preventDefault():void},input:{type:string})=>{
    if(input.type==='mouseLeave')event.preventDefault()
  })})}finally{await host.dispose()}
  const monthly = usageCatalog(server)
  await resize(1440, 900)
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep this draft')
  const limits = page.getByRole('region', { name: 'Usage limits' })
  const google = limits.locator('.limit-stack').getByRole('button', { name: /Google AI Ultra/ })
  await expect(google).toHaveAccessibleName(/Monthly allowance.*74\.6% left/)
  await expect(google).not.toContainText('%')
  const ring = google.locator('svg.limit-rings')
  await expect(ring).toHaveCSS('width', '34px')
  await expect(ring).toHaveCSS('height', '34px')
  await expect(ring.locator('circle.limit-arc')).toHaveAttribute('stroke-dasharray', '74.6 100')
  const codex = limits.locator('.limit-stack').getByRole('button', { name: /Codex/ })
  await expect(codex).toHaveAccessibleName(/Weekly.*8% left/)
  const arcs = codex.locator('circle.limit-arc')
  await expect(arcs).toHaveCount(2)
  await expect(arcs.first()).toHaveAttribute('stroke-dasharray', '8 100')
  await expect(arcs.last()).toHaveAttribute('stroke-dasharray', '80 100')
  await expect(codex.locator('g[data-tone="low"] .limit-arc')).toHaveCount(1)
  await page.screenshot({ path: 'test-results/usage-idle.png', scale: 'css', caret: 'hide' })

  const details = page.getByRole('dialog')
  await codex.hover()
  const windows = details.locator('.limit-window')
  await expect(windows.filter({ hasText: /session/i })).toContainText('80% left')
  await expect(windows.filter({ hasText: 'Weekly' })).toContainText('8% left')
  await expect(composer).toBeFocused()
  // A slow crossing must keep the preview open even between the two surfaces.
  const meter = (await codex.boundingBox())!
  const center = meter.y + meter.height / 2
  // The panel is placed beside its ring a moment after it is drawn.
  await expect.poll(async () => (await details.boundingBox())!.y).toBeLessThan(center)
  const panel = (await details.boundingBox())!
  expect(panel.y + panel.height).toBeGreaterThan(center)
  await page.mouse.move((meter.x + meter.width + panel.x) / 2, center)
  await expect(codex).toHaveAttribute('aria-expanded', 'true')
  expect(await codex.evaluate((button) => button.matches(':hover'))).toBe(true)
  await details.hover()
  await page.screenshot({ path: 'test-results/usage-hover.png', scale: 'css', caret: 'hide' })
  await expect(details).toBeVisible()
  await composer.hover()
  await expect(details).toBeHidden()
  await expect(composer).toBeFocused()

  await codex.hover()
  await expect(details).toBeVisible()
  await codex.click()
  await composer.hover()
  await expect(details.getByRole('button', { name: 'Refresh usage limits' })).toBeVisible()
  await codex.click()
  await expect(details).toBeHidden()

  monthly.used_percent = 36.2
  await page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
  await expect(page.locator('.sidebar')).toBeHidden()
  await google.click()
  const googleDetails = page.getByRole('dialog', { name: 'Usage remaining' })
  await googleDetails.getByRole('button', { name: 'Refresh usage limits' }).click()
  await expect(google).toHaveAccessibleName(/63\.8% left/)
  await expect(ring.locator('circle.limit-arc')).toHaveAttribute('stroke-dasharray', '63.8 100')
  await expect(googleDetails).toContainText('63.8% left')
  await page.keyboard.press('Escape')
  await expect(google).toBeFocused()
  await page.getByRole('button', { name: 'Expand sidebar' }).click()
  const reads = server.calls.filter((c) => c.method === 'model.options' && c.params.picker_usage === true)
  expect(reads.length).toBeGreaterThanOrEqual(2)
  expect(reads.every((c) => c.profile === 'jasper')).toBe(true)
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(google).toHaveCount(0)
  await expect(codex).toHaveCount(0)
  await jasper(page)
  await expect(composer).toHaveValue('Keep this draft')
})

test('Meters keeps all windows visible, labels model caps and retains exact times across a refresh', async ({
  hq: { page, server, resize },
}, info) => {
  const answer = server.answer.bind(server)
  const resets_at = new Date(Date.now() + 3 * 3_600_000).toISOString()
  const windows = [
    { label: 'Current session', used_percent: 20, resets_at },
    { label: 'Weekly', used_percent: 92, resets_at: new Date(Date.now() + 184_500_000).toISOString() },
    { label: 'Studio Pro', used_percent: 100, scope: 'model' },
  ]
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    return {
      providers: [{ slug: 'openai-codex', name: 'OpenAI Codex', models: ['studio'], usage: { windows } }],
    }
  }
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  const meter = page.locator('.limit-stack').getByRole('button', { name: /Codex.*Weekly.*8% left/ })
  await meter.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  const rows = panel.getByRole('group', { name: 'Allowance windows' })
  const session = rows.getByRole('button', { name: /Current session/ })
  const weekly = rows.getByRole('button', { name: /Weekly/ })
  const readings = panel.locator('.limit-reading')
  const current = readings.filter({ hasText: 'Current session' })
  await expect(current).toContainText('80% left')
  await page.screenshot({ path: info.outputPath('expanded-default.png'), scale: 'css' })
  await expect(session).toContainText('80% left')
  await expect(session).toHaveAccessibleName(/Current session.*80% left/)
  await expect(session).not.toContainText('used')
  await expect(session.locator('time')).toHaveAttribute('datetime', resets_at)
  await expect(current.locator('.limit-fill')).toHaveAttribute('width', '80%')
  await expect(readings.filter({ hasText: 'Weekly' })).toContainText('8% left')
  await expect(weekly).toHaveAttribute('data-tone', 'low')
  await expect(weekly).toContainText('Resets in')
  const cap = readings.filter({ hasText: 'Studio Pro' })
  await expect(cap).toContainText('Model limit')
  await expect(cap).toContainText('0% left')
  await expect(cap.locator('.limit-fill')).toHaveAttribute('width', '0%')
  await expect(cap.locator('time')).toHaveCount(0)
  // Only a timed allowance opens, and only it can remind.
  await expect(rows.locator('button.limit-allowance')).toHaveCount(2)
  const bells = rows.getByRole('button', { name: 'Remind Me When It Resets' })
  await expect(bells).toHaveCount(2)
  await expect(bells.nth(0)).not.toHaveAttribute('data-shown')
  await expect(bells.nth(1)).toHaveAttribute('data-shown', 'true')
  await bells.nth(1).click()
  const cancel = rows.getByRole('button', { name: 'Cancel Reset Reminder' })
  await expect(cancel).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: 'test-results/usage-reminder.png', scale: 'css' })
  await cancel.click()
  await expect(bells).toHaveCount(2)
  await meter.focus()
  await panel.getByRole('button', { name: /Codex/ }).focus()
  await page.keyboard.press('Tab')
  await expect(session).toBeFocused()
  await page.keyboard.press('Space')
  await expect(session).toHaveAttribute('aria-pressed', 'true')
  await expect(session).not.toContainText('Resets in')
  await expect(weekly).toContainText('Resets in')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await expect(panel).toBeInViewport({ ratio: 1 })
    await expect(cap).toBeInViewport({ ratio: 1 })
    await expect(current.locator('.limit-fill')).toHaveCSS('transition-duration', '0s')
    await page.screenshot({ path: 'test-results/usage-windows-' + colorScheme + '.png', scale: 'css' })
  }
  windows.reverse()
  await panel.getByRole('button', { name: 'Refresh usage limits' }).click()
  await expect(rows.locator('.limit-allowance').first()).toContainText('Studio Pro')
  await expect(session).toHaveAttribute('aria-pressed', 'true')
  await session.press('Enter')
  await expect(session).toContainText('Resets in')
  windows.pop()
  server.send('jasper', 'jasper-main', 'model_catalog.changed', {})
  await expect(session).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Refresh usage limits' })).toBeFocused()
  await expect(readings.filter({ hasText: 'Weekly' })).toContainText('8% left')
  await expect(weekly).toContainText('8% left')
  await page.keyboard.press('Escape')
  await expect(meter).toBeFocused()
  await expect(draft).toHaveValue('Keep this draft')
})

test('Meters shows every provider and allowance from any ring or overflow, sorted independently', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  const now = Date.now()
  const window = (label: string, left: number, minutes?: number) => ({
    label,
    used_percent: 100 - left,
    resets_at: minutes ? new Date(now + minutes * 60_000).toISOString() : undefined,
  })
  const providers = [
    { slug: 'openai-codex', name: 'OpenAI', windows: [window('Session', 72, 150), window('Weekly', 58, 3840)] },
    { slug: 'anthropic', name: 'Anthropic', windows: [window('Session', 19, 54), window('Weekly', 43, 5940)] },
    { slug: 'google', name: 'Google', windows: [window('Daily', 88, 480)] },
    { slug: 'xai', name: 'xAI', windows: [window('Session', 46)] },
    { slug: 'deepseek', name: 'DeepSeek', windows: [window('Daily', 8, 38)] },
    { slug: 'kimi', name: 'Kimi', windows: [window('Weekly', 91, 8820), window('Ended', 0, -1)] },
  ].map(({ slug, name, windows }) => ({ slug, name, models: ['studio'], usage: { windows } }))
  server.answer = (profile, method, params) =>
    method === 'model.options' && profile === 'jasper' ? { providers } : answer(profile, method, params)
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  const triggers = page.locator('.limit-stack button')
  await expect(triggers).toHaveCount(3)
  await expect(triggers.last()).toHaveText('+4')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  const rows = panel.locator('.limit-summary')
  const labels = rows.locator('.limit-brand')
  const sort = panel.getByRole('button', { name: 'Lowest first' })
  for (const trigger of await triggers.all()) {
    await trigger.click()
    await expect(labels).toHaveText(providers.map(p => p.name))
    await expect(panel.locator('.limit-reading')).toHaveCount(8)
    for (const row of await rows.all()) await expect(row).toBeInViewport({ ratio: 1 })
    await expect(panel.locator('.limit-next')).toContainText('DeepSeek · Daily in 38m')
    await expect(panel).not.toContainText('Ended')
    if (await trigger.getAttribute('aria-label') === 'Usage for 4 providers') {
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
        await page.mouse.move(4, 220)
        await page.screenshot({ path: 'test-results/usage-meters-' + colorScheme + '.png', scale: 'css' })
      }
    }
    await sort.click()
    await expect(labels).toHaveText(['DeepSeek', 'Anthropic', 'xAI', 'OpenAI', 'Google', 'Kimi'])
    await expect(triggers.first()).toHaveAccessibleName(/OpenAI/)
    await rows.first().click()
    await expect(panel.getByRole('region', { name: 'DeepSeek' })).toContainText('8% left')
    await expect(rows).toHaveCount(6)
    await sort.click()
    await expect(labels).toHaveText(providers.map(p => p.name))
    await expect(rows.nth(4)).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
  }
  await expect(draft).toHaveValue('Keep this draft')
})

test('Meters keeps all accounts visible across selection and refresh, then restores the ring', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  const now = Date.now()
  const providers = [
    { slug: 'openai-codex', name: 'OpenAI', models: ['studio'], usage: { windows: [
      { label: 'Session', used_percent: 28, resets_at: new Date(now + 9_000_000).toISOString() },
      { label: 'Weekly', used_percent: 42, resets_at: new Date(now + 230_400_000).toISOString() },
    ] } },
    { slug: 'anthropic', name: 'Claude', models: ['studio'], usage: { windows: [
      { label: 'Session', used_percent: 81 },
    ] } },
    { slug: 'google', name: 'Gemini', models: ['studio'], usage: { windows: [
      { label: 'Daily', used_percent: 12 },
    ] } },
  ]
  server.answer = (profile, method, params) =>
    method === 'model.options' && profile === 'jasper' ? { providers } : answer(profile, method, params)
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  const meter = page.locator('.limit-stack').getByRole('button', { name: /OpenAI.*72% left/ })
  const stack = page.getByRole('region', { name: 'Usage limits' })
  await expect(stack.getByRole('button')).toHaveCount(3)
  await expect(stack).toBeInViewport({ ratio: 1 })
  const [leading, middle, trailing] = await stack.locator('.limit-rings').evaluateAll((rings) =>
    rings.map((ring) => ring.getBoundingClientRect().toJSON()),
  )
  expect(leading.bottom).toBeGreaterThan(middle.top)
  expect(middle.bottom).toBeGreaterThan(trailing.top)
  expect(trailing.left).toBe(leading.left)
  expect(leading.right).toBeLessThan(52)
  if (process.platform === 'darwin') {
    const rail = page.getByRole('navigation', { name: 'Workspace' })
    const search = (await rail.getByRole('button', { name: 'Search', exact: true }).boundingBox())!
    expect(leading.top).toBeGreaterThan(250)
    expect(trailing.bottom).toBeLessThan(search.y)
    expect(search.y - trailing.bottom).toBeLessThan(24)
  } else expect(leading.top).toBeLessThan(process.platform === 'win32' ? 60 : 15)
  await page.mouse.move(4, 220)
  await page.screenshot({ path: 'test-results/usage-stacked.png', scale: 'css' })
  await meter.click()
  const panel = page.getByRole('dialog')
  const openAI = panel.getByRole('button', { name: /OpenAI/ })
  const claude = panel.getByRole('button', { name: /Claude/ })
  await expect(openAI).toBeFocused()
  await expect(openAI).toContainText('72% left')
  await expect(openAI).toContainText('58% left')
  await expect(claude).toContainText('19% left')
  await expect(panel.getByRole('button', { name: /Gemini/ })).toContainText('88% left')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await page.mouse.move(4, 220)
    await page.screenshot({ path: 'test-results/usage-unfold-' + colorScheme + '.png', scale: 'css' })
  }
  await openAI.click()
  await expect(panel.getByRole('region', { name: 'OpenAI' }).locator('time')).toHaveCount(2)
  await openAI.press('ArrowDown')
  await expect(claude).toBeFocused()
  await expect(claude).toHaveAttribute('aria-expanded', 'true')
  await expect(panel.getByRole('region', { name: 'Claude' })).toContainText('19% left')
  await expect(panel.locator('.limit-providers')).toContainText('19% left')
  await expect(panel.locator('time')).toHaveCount(0)
  providers.reverse()
  await panel.getByRole('button', { name: 'Refresh usage limits' }).click()
  await expect(panel.locator('.limit-summary').first()).toHaveAccessibleName(/Gemini/)
  await expect(claude).toHaveAttribute('aria-expanded', 'true')
  await panel.getByRole('button', { name: /Gemini/ }).click()
  await expect(panel.locator('.limit-providers')).toContainText('88% left')
  await page.keyboard.press('Escape')
  await expect(meter).toBeFocused()
  await meter.press('Enter')
  await expect(openAI).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep this draft')
})

test('Lowest first separates logins, sorts by plan allowance and leaves unavailable accounts last', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const accounts = [
    { label: 'Offline', state: 'unavailable' },
    { label: 'Studio', state: 'ready', windows: [
      { label: 'Weekly', used_percent: 12 },
      { label: 'Pro', used_percent: 100, scope: 'model' },
    ] },
    { label: 'Personal', state: 'ready', windows: [{ label: 'Weekly', used_percent: 65 }] },
  ]
  server.answer = (profile, method, params) =>
    method === 'model.options' && profile === 'jasper'
      ? { providers: [{ slug: 'openai', name: 'OpenAI', models: ['studio'], usage: { accounts } }] }
      : answer(profile, method, params)
  await jasper(page)
  await page.locator('.limit-stack button').first().press('Enter')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  const rows = panel.locator('.limit-summary')
  await expect(rows.first()).toContainText('Signed out')
  await expect(rows.first().locator('.limit-reading')).toHaveCount(0)
  await expect(panel.locator('.limit-next')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Lowest first' }).click()
  await expect(rows).toHaveText([/Personal.*35% left/, /Studio.*88% left.*Model limit.*0% left/, /Offline.*Signed out/])
  await rows.first().press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rows.first()).toBeFocused()
})

test('the account list keeps a long selected login visible beyond the initial rings', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  const accounts = Array.from({ length: 9 }, (_, i) => ({
    id: 'hidden-id-' + i,
    label: i === 8 ? 'Studio production team' : 'Desk ' + (i + 1),
    state: 'ready',
    windows: [{ label: 'Daily', used_percent: 10 * i }],
  }))
  server.answer = (profile, method, params) =>
    method === 'model.options' && profile === 'jasper'
      ? { providers: [{ slug: 'openai', name: 'OpenAI', models: ['studio'], usage: { accounts } }] }
      : answer(profile, method, params)
  await jasper(page)
  await resize(520, 500)
  const meter = page.locator('.limit-stack').getByRole('button', { name: /OpenAI.*Desk 1.*100% left/ })
  await meter.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  const first = panel.getByRole('button', { name: /Desk 1/ })
  const last = panel.getByRole('button', { name: /Studio production team/ })
  await first.click()
  await first.press('End')
  await expect(last).toBeFocused()
  await expect(last).toHaveAttribute('aria-expanded', 'true')
  await expect(last.locator('.limit-brand')).toBeInViewport({ ratio: 1 })
  await expect(panel.locator('.limit-providers')).toContainText('20% left')
  await expect(panel).not.toContainText('hidden-id-')
  await last.press('Home')
  await expect(first).toBeFocused()
  await expect(first.locator('.limit-brand')).toBeInViewport({ ratio: 1 })
  await expect(panel.locator('.limit-providers')).toContainText('100% left')
  await page.keyboard.press('Escape')
  await expect(meter).toBeFocused()
})

test('usage details show shared model usage and Escape returns to the meter before closing the drawer', async ({
  hq: { page, server, resize },
}) => {
  usageCatalog(server)
  await jasper(page)
  const google = page.locator('.limit-stack').getByRole('button', { name: /Google AI Ultra.*74\.6% left/ })
  const details = page.getByRole('dialog', { name: 'Usage remaining' })
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    if (width === 520) await expect(page.locator('.sidebar')).toBeHidden()
    await expect(google).toBeInViewport({ ratio: 1 })
    await google.press('Enter')
    await expect(details).toBeInViewport({ ratio: 1 })
    const button = (await google.boundingBox())!
    const panel = (await details.boundingBox())!
    expect(button.x).toBeGreaterThanOrEqual(0)
    expect(button.x + button.width).toBeLessThanOrEqual(52)
    expect(panel.x).toBeGreaterThanOrEqual(52)
    expect(panel.x).toBeLessThan(64)
    if (process.platform === 'darwin') {
      expect(button.y).toBeGreaterThan(height - 200)
      expect(panel.y).toBeLessThan(button.y)
      expect(panel.y + panel.height).toBeGreaterThanOrEqual(button.y + button.height / 2)
    }
    await expect(details).toContainText('Monthly allowance')
    await details.getByRole('button', { name: /Google AI Ultra/ }).click()
    await expect(details).not.toContainText('25.4% used')
    await expect(details).toContainText('74.6% left')
    await expect(details).toContainText(/Resets.*\d/i)
    await expect(details).toContainText(/gemini-4-carbon.*60(?:\.0)?%/i)
    await expect(details).toContainText(/gemini-4-neon.*40(?:\.0)?%/i)
    expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await page.mouse.move(4, 220)
      await page.screenshot({ path: `test-results/usage-${width}-${colorScheme}.png`, scale: 'css' })
    }
    await page.keyboard.press('Escape')
    await expect(details).toBeHidden()
    await expect(google).toBeFocused()
  }
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await google.press('Enter')
  await expect(details).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()
  await expect(page.locator('.sidebar')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.sidebar')).toBeHidden()
})

test('the rail stack keeps overflow accessible with every shortcut pinned', async ({
  hq: { page, server, resize },
}) => {
  usageCatalog(server, true)
  await jasper(page)
  await resize(520, 500)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const more = rail.getByRole('button', { name: 'More', exact: true })
  await more.click()
  const menu = page.getByRole('group', { name: 'More destinations' })
  const available = menu.getByRole('button', { name: /^Pin / })
  await expect(available.first()).toBeVisible()
  // The regular pin list can reach the footer before the larger catalog kicks in.
  if (process.platform === 'darwin') {
    for (const name of ['Tasks', 'Tiles', 'Projects', 'Subagents', 'Inbox', 'Memory', 'Skills'])
      await menu.getByRole('button', { name: 'Pin ' + name, exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(rail.locator('.rail-pins button')).toHaveCount(11)
    await expect(more).toBeInViewport({ ratio: 1 })
    await expect(rail.getByRole('region', { name: 'Usage limits' })).toBeInViewport({ ratio: 1 })
    await more.click()
  }
  // Pinning changes the button to Unpin, so the next shortcut becomes the first match.
  const count = await available.count()
  for (let i = 0; i < count; i++) await available.first().click()
  await expect(available).toHaveCount(0)
  await page.keyboard.press('Escape')
  // The expanded catalog now scrolls at minimum height. Every pin must
  // come fully into view via Tab, while More and the footer stay in place.
  const pins = await rail.locator('.scroll-pins button').all()
  expect(pins.length).toBeGreaterThan(12)
  await pins[0].focus()
  for (const pin of pins) {
    await expect(pin).toBeFocused()
    await expect(pin).toBeInViewport({ratio:1})
    await expect(more).toBeInViewport({ratio:1})
    await page.keyboard.press('Tab')
  }
  await expect(more).toBeFocused()
  for (const button of await rail.locator(':scope > button').all())
    await expect(button).toBeInViewport({ratio:1})
  const stack = page.getByRole('region', { name: 'Usage limits' })
  await expect(stack.getByRole('button')).toHaveCount(3)
  const meters = stack.getByRole('button').last()
  await expect(meters).toHaveAccessibleName('Usage for 2 providers')
  await expect(meters).toHaveText('+2')
  await expect(meters).toBeInViewport({ ratio: 1 })
  if (process.platform === 'darwin') {
    await page.keyboard.press('Tab')
    await expect(stack.getByRole('button').first()).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(stack.getByRole('button').nth(1)).toBeFocused()
  } else await stack.getByRole('button').nth(1).focus()
  await page.keyboard.press('Tab')
  await expect(meters).toBeFocused()
  await page.keyboard.press('Enter')
  const details = page.getByRole('dialog')
  await expect(details).toBeInViewport({ ratio: 1 })
  await expect(details).toContainText('Google AI Ultra')
  await expect(details).toContainText('74.6% left')
  await expect(details).toContainText('Codex')
  await expect(details).toContainText('8% left')
  await expect(details.locator('.limit-summary')).toHaveCount(4)
  await expect(details.locator('.limit-reading').filter({ hasText: '8% left' })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/usage-overflow.png', scale: 'css' })
  await details.getByRole('button', { name: /Google AI Ultra/ }).press('Enter')
  await expect(details).not.toContainText('25.4% used')
  await expect(details).toContainText('gemini-4-carbon')
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()
  await expect(meters).toBeFocused()
  if (process.platform !== 'darwin') await more.focus()
  await page.keyboard.press('Tab')
  await expect(rail.getByRole('button', { name: 'Search', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(rail.getByRole('button', { name: 'Settings', exact: true })).toBeFocused()
})

test('Meters stays local to its window and can reopen over a restored work page', async ({
  hq: { page, server, relaunch },
}) => {
  usageCatalog(server)
  await jasper(page)
  // This fixture supplies usage for Jasper only. Sessions uses the new-chat recipient.
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const recipient = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await recipient.fill('Bot for new chats')
  await recipient.press('Enter')
  await page.getByLabel('Bot for new chats', { exact: true }).selectOption('jasper')
  await page.keyboard.press('Escape')
  await page.locator('#composer').fill('Keep this draft')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Open at launch')
  await search.press('Enter')
  await page.getByLabel('Open at launch', { exact: true }).selectOption('sessions')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Codex.*Weekly.*8% left/ }).click()
  await expect(page.getByRole('dialog', { name: 'Usage remaining' })).toBeVisible()

  const { page: restored } = await relaunch()
  const sessions = restored.getByRole('complementary', { name: 'Sessions', exact: true })
  await expect(sessions).toBeVisible()
  await expect(restored.getByRole('button', { name: 'Chat with Jasper · Change Bot' })).toBeVisible()
  const panel = restored.getByRole('dialog', { name: 'Usage remaining' })
  await expect(panel).toBeHidden()
  const meter = restored.locator('.limit-stack').getByRole('button', { name: /Codex.*Weekly.*8% left/ })
  await meter.press('Enter')
  await expect(panel.locator('.limit-providers')).toContainText('8% left')
  await restored.keyboard.press('Escape')
  await expect(meter).toBeFocused()
  await expect(sessions).toBeVisible()
  const rail = restored.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(restored.locator('#composer')).toHaveValue('Keep this draft')
})

test('the stack follows the workspace Bot without sharing the original chat session', async ({
  hq: { page, server },
}) => {
  usageCatalog(server)
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (profile !== 'atlas' || method !== 'model.options') return answer(profile, method, params)
    return {
      providers: [
        {
          slug: 'community-provider',
          name: 'Community',
          models: ['custom'],
          usage: { windows: [{ label: 'Daily', used_percent: 60 }] },
        },
      ],
    }
  }
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const google = page.locator('.limit-stack').getByRole('button', { name: /Google AI Ultra/ })
  const community = page.locator('.limit-stack').getByRole('button', { name: /Community.*40% left/ })
  await expect(google).toBeVisible()
  await rail.getByRole('button', { name: 'Jobs', exact: true }).click()
  await expect(google).toBeVisible()
  await page.getByLabel('Workspace Bot').selectOption('atlas')
  await expect(community).toBeVisible()
  await expect(google).toHaveCount(0)
  await community.press('Enter')
  const details = page.getByRole('dialog', { name: 'Usage remaining' })
  await expect(details).toContainText('40% left')
  await page.keyboard.press('Escape')
  await expect(community).toBeFocused()
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('atlas')
  expect(server.calls.some((c) => c.profile === 'atlas' && c.method === 'session.stats')).toBe(false)
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(community).toHaveCount(0)
  await expect(google).toBeVisible()
})

test('idle windows do not poll the model catalog, profile events and return to visibility refresh it without another on-demand request',async({hq:{page,server}})=>{
  await page.addInitScript(()=>{
    const schedule=window.setInterval.bind(window)
    const original=new Map<number,()=>void>()
    Reflect.set(window,'probeUsage',()=>{for(const call of original.values())call()})
    window.setInterval=((cb:()=>void,ms:number,...args:unknown[])=>{
      const handle=schedule(cb,ms,...args)
      if(ms===120000)original.set(handle,cb)
      return handle
    }) as typeof window.setInterval
  })
  usageCatalog(server)
  await page.reload()
  await jasper(page)
  await expect(page.getByRole('button',{name:/Google AI Ultra/})).toBeVisible()
  const count=(picker_usage:boolean)=>server.calls.filter(c=>c.profile==='jasper'&&c.method==='model.options'&&c.params.picker_usage===picker_usage).length
  const before=count(false), demand=count(true)
  await page.evaluate(()=>Reflect.get(window,'probeUsage')())
  await page.evaluate(()=>window.hq.rpc('jasper','model.options',{}))
  expect(count(false)).toBe(before)
  await page.evaluate(()=>Object.defineProperty(document,'hidden',{value:true,configurable:true}))
  server.send('jasper','jasper-main','model_catalog.changed',{})
  await page.evaluate(()=>window.hq.rpc('jasper','model.options',{}))
  expect(count(false)).toBe(before)
  await page.evaluate(()=>{
    Reflect.deleteProperty(document,'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(()=>count(false)).toBe(before+1)
  server.send('jasper','jasper-main','model_catalog.changed',{})
  await expect.poll(()=>count(false)).toBe(before+2)
  expect(count(true)).toBe(demand)
})

test('QA22 replacement logins invalidate on-demand limits even when provider labels do not change', async ({
  hq: { page, server },
}) => {
  const monthly = usageCatalog(server)
  await jasper(page)
  const meter = page.locator('.limit-stack').getByRole('button', { name: /Google AI Ultra/ })
  await expect(meter).toHaveAccessibleName(/74\.6% left/)
  const count = () => server.calls.filter(c => c.profile === 'jasper' && c.method === 'model.options' && c.params.picker_usage === true).length
  const initial = count()
  monthly.used_percent = 91.5
  server.send('jasper', 'jasper-main', 'accounts.changed', {})
  await expect(meter).toHaveAccessibleName(/8\.5% left/)
  expect(count()).toBe(initial + 1)
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }))
  monthly.used_percent = 47
  server.send('jasper', 'jasper-main', 'accounts.changed', {})
  await expect(meter).toHaveCount(0)
  expect(count()).toBe(initial + 1)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(meter).toHaveAccessibleName(/53\.0% left/)
  expect(count()).toBe(initial + 2)
})

test('QA22 OpenClaw usage refreshes only advertised limits and keeps the draft through reset and login changes', async ({
  hq,
}, info) => {
  const studio = await gateway(false)
  try {
    let used = 25.4
    let resetAt = Date.now() + 86_400_000
    let calls = 0
    studio.methods['usage.status'] = () => {
      calls++
      if (calls === 1) return { refreshing: true, providers: [] }
      return { providers: [{
        provider: 'fictional', displayName: 'Studio quota', plan: 'Original plan',
        error: 'private account info', windows: [{ label: 'Monthly allowance', usedPercent: used, resetAt }],
      }] }
    }
    const page = await openStudio(hq, studio)
    const meter = page.locator('.limit-stack').getByRole('button', { name: /Studio quota/ })
    const draft = page.locator('#composer')
    await draft.fill('Keep this on Nova')
    await expect(meter).toHaveAccessibleName(/Original plan.*74\.6% left/)
    expect(calls).toBe(2)
    await expect(hq.page.getByRole('button', { name: /Studio quota/ })).toHaveCount(0)
    await meter.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Usage remaining' })
    await expect(panel).toContainText('74.6% left')
    await expect(panel).not.toContainText('25.4% used')
    await expect(panel).toContainText(/Resets.*\d/i)
    await expect(panel).not.toContainText('private account info')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(panel).toBeInViewport()
      await page.screenshot({ path: info.outputPath('openclaw-meter-' + colorScheme + '.png'), scale: 'css' })
    }
    used = 70
    await panel.getByRole('button', { name: 'Refresh usage limits' }).click()
    await expect(meter).toHaveAccessibleName(/30% left/)
    await page.keyboard.press('Escape')
    await expect(meter).toBeFocused()
    used = 90
    resetAt = Date.now() + 1500
    studio.event('accounts.changed', {})
    await expect(meter).toHaveAccessibleName(/10% left/)
    used = 0
    resetAt = Date.now() + 86_400_000
    await expect(meter).toHaveAccessibleName(/100% left/)
    expect(calls).toBe(5)
    await expect(draft).toHaveValue('Keep this on Nova')
    expect(studio.calls.filter(c => c.method === 'usage.status').every(c => !Object.keys(c.params).length)).toBe(true)
  } finally {
    studio.close()
  }
})

test('throttled providers keep dated last_known readings visible until expiry', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const now = Date.now()
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    return {
      provider: 'anthropic',
      providers: [
        {
          slug: 'anthropic',
          name: 'Anthropic',
          authenticated: true,
          models: ['claude-opus-4-6'],
          usage: {
            windows: [],
            last_known: {
              as_of: new Date(now - 180_000).toISOString(),
              expires_at: new Date(now + 1_800_000).toISOString(),
              reason: 'throttled',
              retry_at: new Date(now + 120_000).toISOString(),
              windows: [
                { label: 'Current session', used_percent: 32, resets_at: new Date(now + 7_200_000).toISOString() },
                { label: 'Current week', used_percent: 65, resets_at: new Date(now + 86_400_000).toISOString() },
              ],
            },
          },
        },
      ],
    }
  }
  await jasper(page)
  const meter = page.locator('.limit-stack').getByRole('button', { name: /Anthropic.*Current week.*35% left/ })
  await expect(meter).toBeVisible()
  await expect(meter.locator('circle.limit-arc')).toHaveCount(2)
  await meter.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  await expect(panel).toContainText('Last read')
  await expect(panel).toContainText('refresh throttled')
  await expect(panel).toContainText('68% left')
  await expect(panel).toContainText('35% left')
  await page.keyboard.press('Escape')
})

test('failed provider usage stays unavailable without warm retry bursts', async ({ hq: { page, server, resize } }, info) => {
  test.setTimeout(60_000)
  const answer = server.answer.bind(server)
  let calls = 0
  let usage: null | { windows: [] } | { unavailable: true } | undefined
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    calls++
    return { provider: 'anthropic', providers: [
      { slug: 'anthropic', name: 'Claude', authenticated: true, models: ['example-model'], usage },
      { slug: 'openrouter', name: 'OpenRouter', authenticated: true, models: ['example-model'], usage: {
        windows: [], details: ['Credits balance: $12.34'], accounts: [{ id: 'example-key', label: 'API key', state: 'unknown', windows: [] }],
      } },
    ] }
  }
  await jasper(page)
  await resize(520, 500)
  await page.locator('#composer').fill('Keep this draft')
  const meter = page.locator('.limit-stack').getByRole('button', { name: /Claude/ })
  await expect(meter).toHaveAccessibleName(/unavailable/i)
  await expect(meter.locator('circle.limit-arc')).toHaveCount(0)
  await meter.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  await expect(panel).toContainText('Limits unavailable')
  await expect(panel).toContainText('Not reported')
  await expect(panel.locator('.limit-arc')).toHaveCount(0)
  const initial = calls
  // Cover every old 1/3/6-second warm retry deadline, not just the first render.
  await page.waitForTimeout(11_000)
  expect(calls).toBe(initial)
  let expectedCalls = initial
  for (const missing of [null, { windows: [] } as const, { unavailable: true } as const]) {
    usage = missing as typeof usage
    expectedCalls++
    await panel.getByRole('button', { name: 'Refresh usage limits' }).click()
    await expect.poll(() => calls).toBe(expectedCalls)
    await expect(meter).toHaveAccessibleName(/unavailable/i)
    await page.waitForTimeout(5_000)
    expect(calls).toBe(expectedCalls)
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await page.screenshot({ path: info.outputPath('unavailable-' + colorScheme + '.png'), scale: 'css' })
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
})

test('OpenClaw without usage.status does not guess quotas or try Hermes account operations', async ({ hq }) => {
  const studio = await gateway(false)
  try {
    const page = await openStudio(hq, studio)
    await expect(page.getByRole('region', { name: 'Usage limits' })).toHaveCount(0)
    await expect(page.evaluate(() => window.hq.call('clawUsage', { profile: 'main' }))).rejects.toThrow(/does not offer/)
    expect(studio.calls.filter(c => /^(usage\.|model\.options|session\.stats)/.test(c.method))).toEqual([])
  } finally {
    studio.close()
  }
})

test('missing Claude usage keeps a readable meter without a percentage or an unlimited key bar', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    return {
      provider: 'anthropic',
      providers: [
        { slug: 'anthropic', name: 'Claude', authenticated: true, models: ['example'] },
        { slug: 'openrouter', name: 'OpenRouter', authenticated: true, models: ['example'], usage: { windows: [] } },
      ],
    }
  }
  await jasper(page)
  const meter = page.locator('.limit-stack').getByRole('button', { name: /Claude.*Limits unavailable/ })
  await expect(meter).toBeVisible()
  await expect(meter.locator('circle.limit-arc')).toHaveCount(0)
  await meter.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  await expect(panel).toContainText('Limits unavailable')
  await expect(panel).not.toContainText('OpenRouter')
  await expect(panel.locator('.limit-reading')).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('a provider without a number says why, after the ones that have one', async ({ hq: { page, server } }) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    return { provider: 'openai-codex', providers: [
      { slug: 'openrouter', name: 'OpenRouter', authenticated: true, models: ['example'], usage_note: 'rejected' },
      { slug: 'openai-codex', name: 'Codex', authenticated: true, models: ['example'], usage: {
        windows: [{ label: 'Current week', used_percent: 20 }] } },
      { slug: 'zai', name: 'Z.AI', authenticated: true, models: ['example'], usage_note: 'unsupported' },
    ] }
  }
  await jasper(page)
  const meters = page.locator('.limit-stack').getByRole('button')
  await expect(meters).toHaveCount(2)
  await expect(meters.nth(0)).toHaveAccessibleName(/Codex.*80% left/)
  await expect(meters.nth(1)).toHaveAccessibleName(/OpenRouter.*Key or sign-in rejected/)
  await meters.nth(1).press('Enter')
  await expect(page.getByRole('dialog', { name: 'Usage remaining' })).toContainText('Key or sign-in rejected')
  await page.keyboard.press('Escape')
})

test('expanded allowances change direction live and preserve the choice after restart', async ({
  hq: { app, page, server, resize, relaunch },
}, info) => {
  usageCatalog(server)
  const quiet = await app.evaluate(({ BrowserWindow }) => ({
    loaded: process.env.Q_ELECTRON_QUIET_LOADED,
    opacity: BrowserWindow.getAllWindows()[0].getOpacity(),
    focusable: BrowserWindow.getAllWindows()[0].isFocusable(),
    focused: BrowserWindow.getAllWindows()[0].isFocused(),
  }))
  if (quiet.loaded) expect(quiet).toMatchObject({ opacity: 0, focusable: false, focused: false })
  await jasper(page)
  await resize(520, 500)
  await page.locator('.limit-stack').getByRole('button', { name: /Codex/ }).click()
  const panel = page.getByRole('dialog')
  const account = panel.getByRole('button', { name: /Codex/ })
  await account.click()
  const rows = panel.getByRole('group', { name: 'Allowance windows' })
  const session = rows.locator('.limit-allowance').filter({ hasText: 'Current session' })
  const weekly = rows.locator('.limit-allowance').filter({ hasText: 'Weekly' })
  for (const direction of ['left', 'used', 'left', 'used'] as const) {
    // The same owner event used by detached Settings: leave the account expanded.
    await app.evaluate(({ BrowserWindow }, direction) => {
      BrowserWindow.getAllWindows()[0].webContents.send('hq:event', {
        kind: 'utilityOwner', intent: { type: 'preferences', changes: {
          appearance: { 'hqn.usageBars': direction },
        } },
      })
    }, direction)
    const amount = direction === 'left' ? '80%' : '20%'
    const warning = direction === 'left' ? '8%' : '92%'
    await expect(account).toHaveAttribute('aria-expanded', 'true')
    await expect(session).toHaveAccessibleName('Current session ' + amount + ' ' + direction)
    await expect(session).toContainText(amount + ' ' + direction)
    await expect(weekly).toContainText(warning + ' ' + direction)
    await expect(weekly).toHaveAttribute('data-tone', 'low')
    const bar = account.locator('.limit-reading').filter({ hasText: 'Current session' }).locator('.limit-fill')
    await expect(bar).toHaveAttribute('width', amount)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await page.mouse.move(4, 220)
      await page.screenshot({ path: info.outputPath(`expanded-${direction}-${colorScheme}.png`), scale: 'css' })
    }
  }
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('hq:event', {
      kind: 'utilityOwner', intent: { type: 'preferences', changes: { interfaceStyle: { scale: 'largest' } } },
    })
  })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', contrast: 'more' })
  await expect(page.locator('html')).toHaveAttribute('data-ui-scale', 'largest')
  await expect(account).toHaveAttribute('aria-expanded', 'true')
  await expect(session).toHaveAccessibleName('Current session 20% used')
  await expect(panel).toBeInViewport({ ratio: 1 })
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('expanded-used-dark-largest.png'), scale: 'css' })
  await page.keyboard.press('Escape')
  await resize(1440, 900)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  await expect(settings.getByLabel('Usage Bars', { exact: true })).toHaveValue('used')
  await page.keyboard.press('Escape')
  const { page: restored } = await relaunch()
  await jasper(restored)
  await restored.locator('.limit-stack').getByRole('button', { name: /Codex.*92% used/ }).click()
  const restoredPanel = restored.getByRole('dialog', { name: 'Allowance used' })
  await restoredPanel.getByRole('button', { name: /Codex/ }).click()
  await expect(restoredPanel.locator('.limit-allowance').filter({ hasText: 'Current session' })).toContainText('20% used')
})

test('Usage Bars changes the ring and spoken value together while preserving warnings and the draft', async ({
  hq: {page, server, resize},
}) => {
  usageCatalog(server)
  await resize(1440, 900)
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep this draft')
  const ring = page.locator('.limit-stack').getByRole('button', { name: /Codex/ })
  await expect(ring).toHaveAccessibleName(/Weekly.*8% left/)
  await page.getByRole('button', {name:'Settings',exact:true}).click()
  const settings = page.getByRole('dialog', {name:'Settings',exact:true})
  await settings.getByRole('button', {name:'Appearance',exact:true}).click()
  const choice = settings.getByLabel('Usage Bars', {exact:true})
  await expect(choice).toHaveValue('left')
  await choice.selectOption('used')
  await expect(choice).toHaveValue('used')
  await page.keyboard.press('Escape')
  await expect(ring).toHaveAccessibleName(/Weekly.*92% used/)
  await expect(ring.locator('g[data-tone="low"] .limit-arc')).toHaveAttribute('stroke-dasharray','92 100')
  await ring.click()
  const panel = page.getByRole('dialog', {name:'Allowance used'})
  await panel.getByRole('button',{name:'Most used first'}).click()
  await expect(panel.locator('.limit-reading').filter({hasText:'Weekly'}).first()).toContainText('92% used')
  await expect(panel).toContainText('25.4% used')
  await panel.getByRole('button', { name: /Google AI Ultra/ }).click()
  const detail = panel.getByRole('region', { name: 'Google AI Ultra plan' })
  await expect(detail).toContainText('25.4% used')
  await expect(detail).toContainText(/gemini-4-carbon.*60%/)
  await expect(detail).toContainText(/gemini-4-neon.*40%/)
  await page.screenshot({path:'test-results/allowance-used.png',scale:'css'})
  await page.keyboard.press('Escape')
  await expect(composer).toHaveValue('Keep this draft')
  await resize(720,700)
  await page.getByRole('button', {name:'Search',exact:true}).click()
  const search = page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
  await search.fill('usage bars')
  await search.press('Enter')
  await expect(choice).toHaveValue('used')
  await choice.selectOption('left')
  await page.keyboard.press('Escape')
  await expect(ring).toHaveAccessibleName(/Weekly.*8% left/)
  await expect(composer).toHaveValue('Keep this draft')
})

test('partial model rate limits keep rings drawn and pinned dialog survives overflow shrink', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  const resets_at = new Date(Date.now() + 3_600_000).toISOString()
  let shrink = false
  server.answer = (profile, method, params) => {
    if (method !== 'model.options' || profile !== 'jasper') return answer(profile, method, params)
    const list = [
      {
        slug: 'anthropic',
        name: 'Claude',
        authenticated: true,
        models: ['claude-opus'],
        limit: { scope: 'models', models: { 'claude-opus': resets_at } },
        usage: { windows: [{ label: 'Session', used_percent: 25, resets_at }] },
      },
      { slug: 'openai-codex', name: 'Codex', authenticated: true, models: ['gpt'], usage: { windows: [{ label: 'Weekly', used_percent: 40 }] } },
      { slug: 'google', name: 'Gemini', authenticated: true, models: ['gem'], usage: { windows: [{ label: 'Daily', used_percent: 15 }] } },
      ...(shrink ? [] : [{ slug: 'xai', name: 'Grok', authenticated: true, models: ['grok'], usage: { windows: [{ label: 'Session', used_percent: 50 }] } }]),
    ]
    return { provider: 'anthropic', providers: list }
  }
  await jasper(page)
  await resize(1200, 800)
  const stack = page.locator('.limit-stack')
  const claude = stack.getByRole('button', { name: /Claude.*75% left/ })
  await expect(claude).toBeVisible()
  await expect(claude.locator('circle.limit-arc')).toHaveCount(1)
  await expect(claude.locator('circle[data-blocked]')).toHaveCount(0)

  const more = stack.getByRole('button', { name: 'Usage for 2 providers' })
  await expect(more).toBeVisible()
  await more.click()
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  await expect(panel).toContainText('claude-opus rate limited')
  await expect(panel.locator('.limit-summary')).toHaveCount(4)

  shrink = true
  await panel.getByRole('button', { name: 'Refresh usage limits' }).click()
  await expect(panel).toBeVisible()
  await expect(panel.locator('.limit-summary')).toHaveCount(3)
  await expect(more).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('OpenClaw plans work in Quick thinking and errored OpenClaw providers stay visible in the rail', async ({ hq }) => {
  const studio = await gateway(false)
  try {
    studio.methods['usage.status'] = () => ({
      providers: [
        {
          provider: 'sample',
          displayName: 'Sample',
          plan: 'Max',
          windows: [{ label: 'Session', usedPercent: 32, resetAt: Date.now() + 3_600_000 }],
        },
        {
          provider: 'openai-codex',
          displayName: 'Codex',
          error: 'sk-private-token-error',
          windows: [],
        },
      ],
    })
    const page = await openStudio(hq, studio)
    const stack = page.locator('.limit-stack')
    await expect(stack.getByRole('button', { name: /Sample.*Max.*68% left/ })).toBeVisible()
    const codex = stack.getByRole('button', { name: /Codex.*Unavailable/ })
    await expect(codex).toBeVisible()
    await codex.click()
    const panel = page.getByRole('dialog', { name: 'Usage remaining' })
    await expect(panel).toContainText('The provider could not update these limits.')
    await expect(panel).not.toContainText('sk-private-token-error')
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Quick thinking' }).click()
    const quick = page.locator('.quick-thinking')
    await expect(quick).toBeVisible()
    await expect(quick).toContainText('68% left')
  } finally {
    studio.close()
  }
})

test('Usage moved into More renders cleanly and opens details without clipping', async ({
  hq: { page, server },
}) => {
  usageCatalog(server)
  await jasper(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  const toggle = settings.getByRole('switch', { name: 'Usage on Bots & Sessions' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')

  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'More', exact: true }).click()
  const more = page.locator('#workspace-more')
  const codex = more.locator('.limit-stack').getByRole('button', { name: /Codex.*8% left/ })
  await expect(codex).toBeVisible()
  await codex.click()
  const panel = page.getByRole('dialog', { name: 'Usage remaining' })
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('8% left')
  await page.keyboard.press('Escape')
})
