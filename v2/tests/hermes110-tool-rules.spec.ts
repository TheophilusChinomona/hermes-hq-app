import { expect, test } from './support/fixture'
import { openSettingsResult, settingsGateway } from './support/settings-gateway'
import { base } from './support/studio'

test('tool rules save one Bot’s choice', async ({ hq }) => {
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(({}, base) => {
        const next = globalThis.fetch
        const tools: Record<string, string> = { send_message: 'ask' }
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || url.searchParams.get('profile') !== 'jasper') return next(input, init)
          if (url.pathname === '/api/config/defaults')
            return Response.json({ approvals: { tools: {}, shared_chat_always: false }, cron: { proactive: true } })
          if (url.pathname !== '/api/config') return next(input, init)
          if (init?.method === 'PUT') {
            const sent = JSON.parse(String(init.body)).config
            if (Object.keys(sent).join() !== 'approvals' || Object.keys(sent.approvals).join() !== 'tools') throw Error('Wrong change')
            Object.assign(tools, sent.approvals.tools)
            return Response.json({ ok: true })
          }
          return Response.json({ approvals: { tools } })
        }
      }, base)
    },
    async (page) => {
      await openSettingsResult(page, 'Tool rules')
      const rule = page.getByLabel('Rule for send_message')
      await expect(rule).toHaveValue('ask')
      await rule.selectOption('deny')
      await expect(rule).toHaveValue('deny')
      await page.getByLabel('Tool name or pattern').fill('mcp_mail_*')
      await page.getByRole('button', { name: 'Add rule' }).click()
      await expect(page.getByLabel('Rule for mcp_mail_*')).toBeVisible()
    },
  )
})
