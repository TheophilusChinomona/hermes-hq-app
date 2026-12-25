import type { ElectronApplication, Page } from '@playwright/test'
import type { Notification as Alert } from 'electron'
import { expect, jasper, test } from './support/fixture'
import { openSettingsResult, settingsGateway } from './support/settings-gateway'

test.use({ withMacServices: true })
test.skip(process.platform !== 'darwin', 'Mac Notification Center')

const place = (page: Page, name: string) =>
  page.locator('.place-bar').getByRole('button', { name, exact: true })
type Posted = typeof globalThis & {
  posted: Alert[]
  panes: string[]
  pushFixture: { permission: string; requests: number }
}
const record = (app: ElectronApplication) =>
  app.evaluate(({ Notification }) => {
    const state = globalThis as Posted
    state.posted = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      state.posted.push(this)
    }
    Notification.prototype.close = function () {
      this.emit('close')
    }
  })
const posted = (app: ElectronApplication) => () =>
  app.evaluate(() => (globalThis as Posted).posted.map((a) => [a.title, a.body]))
async function prefer(page: Page, changes: Record<string, unknown>) {
  await page.evaluate((changes) => {
    const saved = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...saved, ...changes }))
  }, changes)
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
}

test('a waiting chat is counted on its pin and its alert says what it asks for', async ({
  hq: { app, page, server },
}, info) => {
  await record(app)
  await jasper(page)
  await prefer(page, { showBody: true })
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await place(page, 'Jobs').click()
  await expect(place(page, 'Jobs')).toHaveAttribute('aria-current', 'page')
  await expect(place(page, 'Chat')).not.toHaveAttribute('data-waiting')
  server.send('jasper', 'jasper-main', 'approval.request', {
    prompt_id: 'approval-1',
    command: 'git push example main',
    choices: ['once', 'deny'],
  })
  await expect.poll(posted(app)).toEqual([['Jasper', 'Wants to run: git push example main']])
  await expect(place(page, 'Chat')).toHaveAttribute('data-waiting')
  await expect(place(page, 'Chat')).toHaveAttribute('data-updates', '1')
  await expect(place(page, 'Chat')).toHaveAccessibleDescription('Chats waiting for you: 1')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('waiting-' + colorScheme + '.png'), scale: 'css' })
  }
  server.send('jasper', 'jasper-main', 'approval.settled', { prompt_id: 'approval-1' })
  await expect(place(page, 'Chat')).not.toHaveAttribute('data-waiting')
})

test('a waiting chat this window never opened is counted where it is listed', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  // With Sessions pinned, a Bot’s main chat still belongs to Chat.
  await prefer(page, { nativePins: ['sessions'], pinCounts: true })
  await expect(place(page, 'Chat')).not.toHaveAttribute('data-waiting')
  server.profiles.find((b) => b.name === 'atlas')!.canonical_session = {
    id: 'atlas-main',
    last_active: 1,
    preview: 'Ready.',
  }
  server.waiting.add('atlas-main')
  await page.reload()
  await expect(place(page, 'Chat')).toHaveAttribute('data-waiting', { timeout: 15000 })
  await expect(place(page, 'Chat')).toHaveAccessibleDescription('Chats waiting for you: 1')
  await expect(place(page, 'Sessions')).not.toHaveAttribute('data-waiting')
  await expect(page.locator('[data-profile="atlas"]').first()).toContainText('Waiting for your reply')
  await page.screenshot({ path: info.outputPath('unopened-waiting.png'), scale: 'css' })
})

test('the Sessions pin marks its own unread side chats', async ({ hq: { app, page, server } }, info) => {
  await record(app)
  server.threads.set('jasper-paper', [{ role: 'assistant', text: 'A fictional note.', row_id: 1 }])
  server.titles.set('jasper-paper', 'Paper stock')
  await jasper(page)
  await prefer(page, { nativePins: ['sessions'], pinCounts: true })
  const tabs = page.getByRole('group', { name: 'Chat tabs for Jasper' })
  await tabs.getByRole('button', { name: /Paper stock/ }).click()
  await page.locator('#composer').fill('hold paper')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-paper')).toBe(true)
  await tabs.getByRole('button', { name: /Bot Chat/ }).click()
  await place(page, 'Jobs').click()
  await expect(place(page, 'Sessions')).not.toHaveAttribute('data-updates')
  server.complete('jasper', 'Stock confirmed.', 'jasper-paper')
  await expect(place(page, 'Sessions')).toHaveAttribute('data-updates', '1')
  await expect(place(page, 'Sessions')).toHaveAccessibleDescription('Unread chats: 1')
  await expect(place(page, 'Sessions')).not.toHaveAttribute('data-waiting')
  await expect(place(page, 'Chat')).not.toHaveAttribute('data-updates')
  await page.screenshot({ path: info.outputPath('sessions-unread.png'), scale: 'css' })
})

test('Settings says when macOS holds back alerts and opens the right page', async ({
  hq: { app, page, resize },
}, info) => {
  await app.evaluate(({ shell }) => {
    const state = globalThis as Posted
    state.pushFixture.permission = 'denied'
    state.panes = []
    shell.openExternal = async (url) => {
      state.panes.push(url)
    }
  })
  await jasper(page)
  await openSettingsResult(page, 'Notifications')
  const blocked = page.getByText('Notifications are off for HQ Bot in System Settings')
  const replies = page.getByRole('switch', { name: 'New replies' })
  await expect(blocked).toBeVisible()
  await expect(replies).toBeDisabled()
  for (const [width, height, colorScheme] of [
    [1440, 900, 'light'],
    [520, 500, 'dark'],
  ] as const) {
    await resize(width, height)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(blocked).toBeVisible()
    await page.screenshot({ path: info.outputPath('blocked-' + colorScheme + '.png'), scale: 'css' })
  }
  await page.getByRole('button', { name: 'Open System Settings', exact: true }).click()
  await expect
    .poll(() => app.evaluate(() => (globalThis as Posted).panes))
    .toEqual([
      'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.hqbot.preview2.mac',
    ])
  await app.evaluate(() => {
    ;(globalThis as Posted).pushFixture.permission = 'allowed'
  })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(blocked).toBeHidden()
  await expect(replies).toBeEnabled()
})

test('a new email draft posts an alert that opens it', async ({ hq: { app, page } }) => {
  await record(app)
  await app.evaluate(({ systemPreferences }) => {
    systemPreferences.canPromptTouchID = () => true
    systemPreferences.promptTouchID = async () => {}
    const next = globalThis.fetch
    const state = globalThis as typeof globalThis & { drafting: boolean }
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (!url.pathname.startsWith('/api/plugins/hermes-hq-push/device-access/')) return next(input, init)
      if (init?.method === 'PUT') {
        state.drafting = true
        return Response.json({ ok: true, access: JSON.parse(String(init.body)).access })
      }
      if (!url.pathname.endsWith('/pending')) return Response.json({ ok: true, accepted: true })
      const requests = state.drafting
        ? [
            {
              id: '2'.repeat(32),
              profile: 'jasper',
              op: 'drafts.create',
              created: Date.now() / 1000,
              args: {
                kind: 'email',
                to: ['ann@example.com'],
                cc: [],
                subject: 'Room date',
                body: 'Can you confirm Tuesday?',
              },
            },
          ]
        : []
      state.drafting = false
      return Response.json({ requests })
    }
  })
  await jasper(page)
  await prefer(page, { showBody: true })
  await openSettingsResult(page, 'Device Access')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Email & text drafts', exact: true }).click()
  await panel.getByRole('switch', { name: 'Prepare email drafts', exact: true }).click()
  // The person moves to another app before the Bot writes.
  await page.evaluate(() => {
    document.hasFocus = () => false
  })
  await panel.getByRole('button', { name: 'Save access', exact: true }).click()
  await expect
    .poll(posted(app), { timeout: 15000 })
    .toEqual([['Jasper wrote an email', 'To ann@example.com: Can you confirm Tuesday?']])
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await app.evaluate(() => (globalThis as Posted).posted[0].emit('click', {} as Electron.Event))
  await expect(panel).toContainText('Can you confirm Tuesday?')
  await expect(panel.getByRole('button', { name: 'Review in Mail', exact: true })).toBeVisible()
})

test('a gateway that cannot push says so before anything is shared', async ({ hq }, info) => {
  const { app } = hq
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(() => {
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          return url.pathname === '/api/plugins/hermes-hq-push/status'
            ? new Response(null, { status: 404 })
            : next(input, init)
        }
      })
    },
    async (remote) => {
      await openSettingsResult(remote, 'Notifications')
      const toggle = remote.getByRole('switch', { name: 'Notify when closed' })
      await toggle.click()
      const dialog = remote.getByRole('dialog', { name: 'Notify when closed' })
      await expect(dialog).toContainText('Studio can’t send alerts to this Mac while HQ Bot is closed.')
      await expect(dialog.getByRole('button', { name: 'Enable push' })).toHaveCount(0)
      await remote.screenshot({ path: info.outputPath('no-push.png'), scale: 'css' })
      await dialog.getByRole('button', { name: 'Done', exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      expect(await app.evaluate(() => (globalThis as Posted).pushFixture.requests)).toBe(0)
    },
  )
})

test('Jobs counts failed and late jobs across Bots, and clears as chosen', async ({
  hq: { page, resize, server },
}, info) => {
  const failed = {
    job_id: 'sample-press',
    name: 'Press check',
    state: 'scheduled',
    enabled: true,
    schedule: '0 6 * * 1',
    last_status: 'error',
    last_error: 'Sample failure',
    last_run_at: '2026-01-05T12:00:00Z',
    next_run_at: '2036-01-07T12:00:00Z',
  }
  const late = {
    job_id: 'sample-late',
    name: 'Late shipment',
    state: 'scheduled',
    enabled: true,
    schedule: '0 6 * * 1',
    last_status: 'ok',
    next_run_at: '2022-01-03T12:00:00Z',
  }
  server.jobs.set('atlas', [failed, late])
  await jasper(page)
  await prefer(page, {})
  const pin = place(page, 'Jobs')
  await expect(pin).toHaveAttribute('data-updates', '2')
  await expect(pin).toHaveAccessibleDescription('Jobs that need attention: 2')
  for (const [width, height, colorScheme] of [
    [1440, 900, 'light'],
    [1440, 900, 'dark'],
    [520, 500, 'dark'],
  ] as const) {
    await resize(width, height)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.screenshot({
      path: info.outputPath('jobs-count-' + width + '-' + colorScheme + '.png'),
      scale: 'css',
    })
  }
  await resize(1440, 900)
  // A failure can be dismissed from the pin. The late run stays.
  await pin.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Dismiss Failure' }).click()
  await expect(pin).toHaveAttribute('data-updates', '1')
  // A change on the gateway is read without opening Jobs.
  server.jobs.set('jasper', [{ ...failed, last_run_at: '2026-01-06T12:00:00Z' }])
  server.send('jasper', '', 'cron.changed', {})
  await expect(pin).toHaveAttribute('data-updates', '2')
  await pin.click()
  const jobs = page.locator('.jobs-workspace')
  const all = jobs.getByRole('button', { name: 'All Bots' })
  await expect(all).toHaveText('All Bots (1)')
  await page.screenshot({ path: info.outputPath('jobs-elsewhere.png'), scale: 'css' })
  await jobs.getByRole('button', { name: /Press check/ }).click()
  await jobs.getByRole('button', { name: 'Dismiss issue' }).click()
  await expect(pin).toHaveAttribute('data-updates', '1')
  await prefer(page, { appearance: { 'hqn.jobsBadgeClear': 'whenSeen' } })
  await expect(pin).toHaveAttribute('data-updates', '1')
  await pin.click()
  await expect(all).toHaveText('All Bots (1)')
  await all.click()
  await expect(jobs).toContainText('Late shipment')
  await expect(pin).not.toHaveAttribute('data-updates')
  await page.reload()
  await expect(page.locator('.jobs-workspace, .chat-title').first()).toBeVisible()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Jobs Badge')
  await search.press('Enter')
  await expect(page.locator('.agent-top h2')).toHaveText('Appearance')
  const choice = page.getByRole('combobox', { name: 'Jobs Badge' })
  await expect(choice).toHaveValue('whenSeen')
  await expect(pin).not.toHaveAttribute('data-updates')
  await page.screenshot({ path: info.outputPath('jobs-badge-setting.png'), scale: 'css' })
  await choice.selectOption('whenFixed')
  await expect(pin).toHaveAttribute('data-updates', '1')
})
