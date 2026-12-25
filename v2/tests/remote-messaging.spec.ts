import { test, expect } from './support/fixture'
import { settingsGateway, openSettingsResult, settingsButton } from './support/settings-gateway'
import { base } from './support/studio'

test('a named gateway reviews channel checks and immediate email webhook activation inside the selected Bot', async ({
  hq,
}) => {
  await settingsGateway(
    hq,
    async (app) =>
      app.evaluate((_, base) => {
        const next = globalThis.fetch
        const subscriptions: Record<string, unknown>[] = []
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !/^\/api\/(messaging|webhooks)/.test(url.pathname))
            return next(input, init)
          if (url.searchParams.get('profile') !== 'jasper') return new Response(null, { status: 403 })
          if (url.pathname === '/api/messaging/platforms')
            return Response.json({
              platforms: [
                {
                  id: 'slack',
                  name: 'Slack',
                  description: 'Team messages',
                  enabled: true,
                  configured: true,
                  state: 'connected',
                  env_vars: [
                    {
                      key: 'SLACK_BOT_TOKEN',
                      prompt: 'Bot token',
                      is_password: true,
                      is_set: true,
                      value: 'masked-on-read',
                    },
                  ],
                },
              ],
            })
          if (url.pathname === '/api/messaging/platforms/slack/test' && init?.method === 'POST')
            return Response.json({ ok: true, message: 'Saved channel connected' })
          if (url.pathname === '/api/webhooks' && init?.method === 'POST') {
            const data = JSON.parse(String(init.body))
            if (
              data.deliver_chat_id !== 'client@fixture.invalid' ||
              !data.deliver_only ||
              data.deliver !== 'email' ||
              data.secret !== 'test-only-not-shared' ||
              data.skills.length ||
              subscriptions.length
            )
              return new Response(null, { status: 422 })
            subscriptions.push({ ...data, secret_set: true, enabled: true })
            return Response.json(data)
          }
          if (url.pathname === '/api/webhooks') return Response.json({ enabled: true, subscriptions })
          return new Response(null, { status: 404 })
        }
      }, base),
    async (page) => {
      const click = (label: string) => settingsButton(page, label).click()
      await openSettingsResult(page, 'Channels & pairing')
      await page.getByRole('button', { name: /Manage messaging platforms/ }).click()
      await page.getByRole('button', { name: /Slack.*Team messages/ }).click()
      await click('Test saved connection')
      await expect(page.getByText('Saved channel connected')).toBeVisible()
      await expect(page.getByText('Test message delivery')).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('masked-on-read')
      await openSettingsResult(page, 'Channels & pairing')
      await click('Webhooks')
      await click('New webhook')
      await page.getByLabel('Webhook name').fill('delivery')
      await page.getByLabel('Webhook signing secret').fill('test-only-not-shared')
      await page.getByLabel('Webhook delivery').selectOption('email')
      await page.getByLabel('Recipient email').fill('client@fixture.invalid')
      await page.getByLabel('Webhook message').selectOption('direct')
      await page.getByLabel('Message template').fill('Build {status}')
      await click('Review webhook')
      await expect(page.getByText(/Create and activate the live route delivery/)).toContainText(
        'client@fixture.invalid',
      )
      await expect(page.locator('body')).not.toContainText('test-only-not-shared')
      await click('Create and enable webhook')
      await expect(page.getByText('Live webhook created.')).toBeVisible()
      const answer = await page.evaluate(() => window.hq.call('agentWebhooks', { profile: 'jasper' }))
      expect(answer.items[0]).toMatchObject({
        name: 'delivery',
        direct: true,
        enabled: true,
        deliver: 'email',
        destination: 'client@fixture.invalid',
      })
      expect(JSON.stringify(answer)).not.toContain('test-only-not-shared')
    },
  )
})

test('a blocked chat app says why, a channel links to its guide, and a change that waits for a restart offers it', async ({
  hq,
}, info) => {
  await settingsGateway(
    hq,
    async (app) =>
      app.evaluate(({ shell }, base) => {
        const next = globalThis.fetch
        const sent: string[] = []
        Object.assign(globalThis, { restartCalls: sent })
        const open = shell.openExternal
        shell.openExternal = async (url) =>
          url.startsWith('https://example.com/') ? void sent.push('open ' + url) : open.call(shell, url)
        let enabled = false,
          polls = 0
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !/^\/api\/(messaging|gateway\/restart|actions)/.test(url.pathname))
            return next(input, init)
          const method = init?.method ?? 'GET'
          if (method !== 'GET') sent.push(method + ' ' + url.pathname + ' ' + url.searchParams.get('profile'))
          if (url.pathname === '/api/gateway/restart')
            return Response.json({ ok: true, name: 'gateway-restart', pid: 7 })
          if (url.pathname === '/api/actions/gateway-restart/status')
            return Response.json(
              polls++
                ? { name: 'gateway-restart', pid: 7, running: false, exit_code: 0, lines: [] }
                : { name: 'gateway-restart', pid: 7, running: true, lines: [] },
            )
          if (method === 'PUT') {
            enabled = JSON.parse(String(init!.body)).enabled
            return Response.json({
              ok: true,
              live: { applied: false, detail: 'Slack starts with the gateway' },
            })
          }
          return Response.json({
            platforms: [
              {
                id: 'slack',
                name: 'Slack',
                description: 'Team messages',
                enabled,
                configured: true,
                state: 'connected',
                env_vars: [],
                docs_url: 'https://example.com/slack',
              },
            ],
            available: [
              {
                name: 'signal-chat',
                title: 'Signal',
                summary: 'Private chats',
                blocked: 'lazy_installs_off',
                blocked_reason: 'Installs are off on this gateway.',
                install_command: 'hermes plugins install signal-chat',
              },
            ],
          })
        }
      }, base),
    async (page) => {
      await openSettingsResult(page, 'Channels & pairing')
      await page.getByRole('button', { name: /Manage messaging platforms/ }).click()
      await page.getByRole('button', { name: 'Details for Signal' }).click()
      const why = page.getByRole('dialog', { name: 'Can’t Install Signal Here' })
      await expect(why).toContainText('Installs are off on this gateway.')
      await expect(why).toContainText('hermes plugins install signal-chat')
      await expect(why.getByRole('button', { name: 'Copy Command' })).toBeVisible()
      await why.screenshot({ path: info.outputPath('blocked.png'), scale: 'css' })
      await why.getByRole('button', { name: 'Done' }).click()
      await page.getByRole('button', { name: /Slack.*Team messages/ }).click()
      await page.getByRole('button', { name: 'Setup Guide' }).click()
      await page.getByRole('checkbox', { name: /Enable Slack/ }).check()
      await page.getByRole('button', { name: 'Review channel changes' }).click()
      await page.getByRole('button', { name: 'Apply channel changes' }).click()
      await expect(
        page.getByText('Restart your gateway to use this change (Slack starts with the gateway).'),
      ).toBeVisible()
      await page.screenshot({ path: info.outputPath('restart.png'), scale: 'css' })
      const calls = () =>
        hq.app.evaluate(() => (globalThis as unknown as { restartCalls: string[] }).restartCalls)
      await page.getByRole('button', { name: 'Restart Gateway…' }).click()
      const ask = page.getByRole('dialog', { name: 'Restart Your Gateway?' })
      await expect(ask).toContainText('Bots stop for a moment and running replies are interrupted.')
      await ask.getByRole('button', { name: 'Cancel' }).click()
      expect(await calls()).toEqual([
        'open https://example.com/slack',
        'PUT /api/messaging/platforms/slack jasper',
      ])
      await page.getByRole('button', { name: 'Restart Gateway…' }).click()
      await ask.getByRole('button', { name: 'Restart', exact: true }).click()
      await expect(page.getByText('Restarting…')).toBeVisible()
      await expect(page.getByText('Gateway Restarted')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: 'Restart Gateway…' })).toHaveCount(0)
      expect((await calls()).at(-1)).toBe('POST /api/gateway/restart jasper')
    },
  )
})
