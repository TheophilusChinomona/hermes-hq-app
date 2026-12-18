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
