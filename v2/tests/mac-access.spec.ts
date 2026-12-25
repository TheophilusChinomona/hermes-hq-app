import { test, expect, jasper } from './support/fixture'

test.use({ withMacServices: true, withAgent: true })
test('Escape closes Device Access without a discard prompt while permissions load', async ({
  hq: { page, app },
}) => {
  test.skip(process.platform !== 'darwin')
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep this unsent')
  const release = await app.evaluateHandle(() => {
    let resume!: () => void
    const macStatusGate = new Promise<void>((resolve) => { resume = resolve })
    Object.assign(globalThis, { macStatusGate })
    return () => resume()
  })
  try {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Device Access')
    await search.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    await expect(panel.locator('.agent-top h2')).toHaveText('Device Access')
    await expect(panel.getByLabel('Loading').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(draft).toHaveValue('Keep this unsent')
  } finally {
    await release.evaluate((resume) => resume())
  }
})

test('Device Access reviews separate grants, drafts and redacted outcomes in a small Mac window', async ({
  hq: { page, app, resize },
}, info) => {
  test.skip(process.platform !== 'darwin')
  page.setDefaultTimeout(7000)
  await app.evaluate(({ systemPreferences }) => {
    systemPreferences.canPromptTouchID = () => true
    systemPreferences.promptTouchID = async () => {}
    const sent: unknown[] = []
    const next = globalThis.fetch
    let contact = false,
      draft = false
    Object.assign(globalThis, { macCalls: sent })
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (!url.pathname.startsWith('/api/plugins/hermes-hq-push/device-access/')) return next(input, init)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      sent.push({ path: url.pathname, method: init?.method, body })
      if (init?.method === 'PUT') {
        contact = !!body.access.contacts?.email
        draft = !!body.access.drafts?.email
        return Response.json({ ok: true, access: body.access })
      }
      if (url.pathname.endsWith('/pending')) {
        const created = Date.now() / 1000
        const requests = [
          ...(contact
            ? [
                {
                  id: '1'.repeat(32),
                  profile: 'jasper',
                  op: 'contacts.search',
                  args: { query: 'Dana' },
                  created,
                },
              ]
            : []),
          ...(draft
            ? [
                {
                  id: '2'.repeat(32),
                  profile: 'jasper',
                  op: 'drafts.create',
                  args: {
                    kind: 'email',
                    to: ['dana@example.test'],
                    cc: ['studio+press@example.test'],
                    subject: 'Studio date',
                    body: 'Can you confirm Tuesday?',
                  },
                  created,
                },
              ]
            : []),
        ]
        contact = draft = false
        return Response.json({ requests })
      }
      return Response.json({ ok: true, accepted: true })
    }
  })
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.locator('#composer').fill('Hold my place')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Device Access')
  await search.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings' })
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click()
  const toggle = (name: string) => panel.getByRole('switch', { name, exact: true })
  await expect(panel.getByRole('button', { name: 'Contacts', exact: true })).toBeVisible()
  const calls = () => app.evaluate(() => (globalThis as any).macCalls)
  expect(await calls()).toEqual([])
  await click('Contacts')
  await toggle('Email addresses').press('Space')
  await expect(toggle('Phone numbers')).not.toBeChecked()
  await click('Settings navigation')
  const finder = panel.getByRole('combobox', { name: 'Search settings' })
  await finder.fill('Photos')
  await finder.press('Enter')
  await expect(panel.getByRole('alertdialog', { name: 'Unsaved changes' })).toBeVisible()
  await click('Keep editing')
  await expect(finder).toHaveValue('Photos')
  await click('Clear settings search')
  await panel.getByRole('button', { name: /^Gateways ·/ }).click()
  await page.getByRole('button', { name: /Browse all Bots/ }).click()
  await page.getByRole('dialog', { name: 'All Gateways' }).getByRole('button', { name: /Atlas/ }).click()
  await expect(panel.getByRole('alertdialog', { name: 'Unsaved changes' })).toBeVisible()
  await click('Keep editing')
  await page.keyboard.press('Escape')
  await expect(toggle('Email addresses')).toBeChecked()
  await page.screenshot({ path: info.outputPath('light.png') })
  await click('Save access')
  await expect(panel.getByRole('button', { name: 'Email & text drafts', exact: true })).toBeVisible()
  const grants = (await calls())[0]
  expect(grants).toMatchObject({
    method: 'PUT',
    body: {
      access: { contacts: { phone: false, email: true, birthday: false, address: false } },
      platform: 'mac',
    },
  })
  await panel.getByRole('button', { name: /Recent requests/ }).click()
  await expect(panel).toContainText('Answered')
  await expect(panel).not.toContainText(/Dana|example.test/)
  await click('Device Access')
  await click('Email & text drafts')
  await toggle('Prepare email drafts').click()
  await click('Save access')
  await expect(panel).toContainText('Review drafts')
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await panel.getByRole('button', { name: /Review drafts/ }).click()
  await expect(panel).toContainText('dana@example.test')
  await expect(panel).toContainText('studio+press@example.test')
  await expect(panel).toContainText('Studio date')
  await expect(panel).toContainText('Can you confirm Tuesday?')
  await page.screenshot({ path: info.outputPath('mail.png') })
  const opened = () =>
    app.evaluate(() => (globalThis as any).macAttempts.filter((v: any) => v.action === 'compose').length)
  expect(await opened()).toBe(0)
  await click('Review in Mail')
  await expect.poll(opened).toBe(1)
  const reviewed = await app.evaluate(
    () => (globalThis as any).macAttempts.find((v: any) => v.action === 'compose').draft,
  )
  expect(reviewed).toMatchObject({
    profile: 'jasper',
    to: ['dana@example.test'],
    cc: ['studio+press@example.test'],
    subject: 'Studio date',
    body: 'Can you confirm Tuesday?',
  })
  const receipts = (await calls()).filter((call: any) => call.path.endsWith('/results/' + '2'.repeat(32)))
  expect(receipts).toHaveLength(1)
  expect(receipts[0].body).toMatchObject({ status: 'done', result: { draft: 'waiting', kind: 'email' } })
  expect(JSON.stringify(receipts)).not.toMatch(/dana@|press@|Studio date|confirm Tuesday/)
  await click('Discard')
  await click('Cancel')
  await expect(panel).toContainText('Can you confirm Tuesday?')
  await click('Discard')
  await click('Delete draft')
  await expect(panel).toContainText('No pending drafts')
  await click('Device Access')
  await click('Stop sharing')
  await expect.poll(async () => (await calls()).at(-1)?.method).toBe('DELETE')
  await expect(panel.getByRole('button', { name: 'Stop sharing' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Hold my place')
})

test('Device Access opens from Settings and its pin, and cancelled choices never ask macOS for access', async ({
  hq: { page, app, resize },
}, info) => {
  test.skip(process.platform !== 'darwin')
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep my studio draft')
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const toggle = (name: string) => panel.getByRole('switch', { name, exact: true })
  for (const compact of [false, true]) {
    await resize(compact ? 520 : 1440, compact ? 500 : 900)
    await page.emulateMedia({ colorScheme: compact ? 'dark' : 'light', reducedMotion: 'reduce' })
    await rail.getByRole('button', { name: 'Settings', exact: true }).click()
    if (compact) await button('Settings navigation').click()
    await panel
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('button', { name: 'Device Access' })
      .click()
    await button('Photos').click()
    await toggle('Find photos and videos').press('Space')
    await expect(toggle('Send a photo from search results')).not.toBeChecked()
    await button('Cancel').click()
    await button('Location').click()
    const locked = toggle('Also while locked or in the background')
    await expect(locked).toBeDisabled()
    await toggle('Exact coordinates').press('Space')
    await expect(toggle('City')).toBeChecked()
    await expect(toggle('Street address')).toBeChecked()
    await expect(locked).not.toBeChecked()
    await page.screenshot({ path: info.outputPath(compact ? 'location-dark.png' : 'location-light.png') })
    await button('Cancel').click()
    await expect(button('Contacts')).toBeVisible()
    await button('Close dialog').click()
    await expect(panel).toBeHidden()
    await expect(composer).toHaveValue('Keep my studio draft')
  }
  await rail.getByRole('button', { name: 'More', exact: true }).press('Enter')
  await rail.getByRole('button', { name: 'Edit pins' }).click()
  const pins = page.getByRole('dialog', { name: 'Edit pins' })
  await pins.getByLabel('Add destination').selectOption('device-access')
  await pins.getByRole('button', { name: 'Done', exact: true }).click()
  await rail.getByRole('button', { name: 'Device Access', exact: true }).click()
  await expect(button('Contacts')).toBeVisible()
  await button('Photos').click()
  await expect(toggle('Find photos and videos')).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(composer).toHaveValue('Keep my studio draft')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  expect(
    await app.evaluate(() =>
      (globalThis as any).macAttempts.filter((v: any) =>
        ['authorize', 'perform', 'compose'].includes(v.action),
      ),
    ),
  ).toEqual([])
})

test('A Bot’s timer, alarm and text draft wait in Device Access for their owner', async ({ hq: { page, app, resize } }, info) => {
  test.skip(process.platform !== 'darwin')
  page.setDefaultTimeout(7000)
  type Demo = typeof globalThis & { asks: Record<string, unknown>[]; answers: Record<string, any>[]; saved: Record<string, any>[] }
  await app.evaluate(({ systemPreferences }) => {
    systemPreferences.canPromptTouchID = () => true
    systemPreferences.promptTouchID = async () => {}
    const demo = globalThis as Demo
    Object.assign(demo, { asks: [], answers: [], saved: [] })
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (!url.pathname.startsWith('/api/plugins/hermes-hq-push/device-access/')) return next(input, init)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (init?.method === 'PUT') {
        demo.saved.push(body.access)
        return Response.json({ ok: true, access: body.access })
      }
      if (url.pathname.endsWith('/pending')) return Response.json({ requests: demo.asks.splice(0) })
      if (url.pathname.includes('/results/')) demo.answers.push(body)
      return Response.json({ ok: true, accepted: true })
    }
  })
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Device Access')
  await search.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings' })
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click()
  await click('Alarms & timers')
  await panel.getByRole('switch').first().click()
  await click('Save access')
  await click('Email & text drafts')
  await panel.getByRole('switch', { name: 'Prepare text message drafts', exact: true }).click()
  await click('Save access')
  await expect.poll(() => app.evaluate(() => (globalThis as Demo).saved.at(-1))).toMatchObject({ alarms: { set: true }, drafts: { email: false, text: true } })
  await app.evaluate(() => {
    const created = Date.now() / 1000
    const ask = (id: string, op: string, args: unknown) => ({ id: id.repeat(32), profile: 'jasper', op, args, created })
    ;(globalThis as Demo).asks.push(
      ask('3', 'alarms.timer', { seconds: 3600, label: 'Tea' }),
      ask('4', 'alarms.set', { time: '07:30', repeat: ['weekdays'], label: 'Studio' }),
      ask('5', 'drafts.create', { kind: 'text', to: ['555-0142'], body: 'Running late' }),
    )
  })
  await click('Check for requests')
  await expect.poll(() => app.evaluate(() => (globalThis as Demo).answers.length)).toBe(3)
  await click('Alarms & timers')
  const row = (name: string) => panel.locator('.row').filter({ hasText: name })
  await expect(row('Tea')).toContainText('jasper')
  await expect(row('07:30 · Studio')).toBeVisible()
  expect(await panel.locator('.agent-scroll, .settings-body').first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  await row('Tea').scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('alarms.png') })
  await row('Tea').getByRole('button', { name: 'Cancel' }).click()
  await expect(row('Tea')).toHaveCount(0)
  await expect(row('07:30 · Studio')).toBeVisible()
  await click('Device Access')
  await panel.getByRole('button', { name: /Review drafts/ }).click()
  await expect(panel).toContainText('Running late')
  await page.screenshot({ path: info.outputPath('text.png') })
  await click('Review in Messages')
  const composed = () => app.evaluate(() => (globalThis as any).macAttempts.find((v: any) => v.action === 'compose')?.draft)
  await expect.poll(composed).toMatchObject({ kind: 'text', to: ['555-0142'], body: 'Running late' })
})
