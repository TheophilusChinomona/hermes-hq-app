import { expect, test } from './support/fixture'
import { settingsGateway, openSettingsResult, settingsButton } from './support/settings-gateway'
import { base } from './support/studio'
test('MCP discovery, search and reviewed grants stay with one Bot and preserve other permissions', async ({
  hq,
}, info) => {
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(({}, base) => {
        const next = globalThis.fetch
        const permissions = { other: 'auto_review', verify_notes: 'always_allow' }
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base) return next(input, init)
          if (url.pathname === '/api/plugins/hermes-hq-push/status')
            return Response.json({ toolPermissions: true })
          if (url.searchParams.get('profile') !== 'jasper') return next(input, init)
          if (url.pathname === '/api/mcp/servers')
            return Response.json({
              servers: [{ name: 'local-notes', source: 'config', tools: { permissions } }],
            })
          if (url.pathname === '/api/config' && init?.method === 'PUT') {
            const submitted = JSON.parse(String(init.body)).config.mcp_servers['local-notes'].tools
            if (
              submitted.permissions.other !== undefined ||
              submitted.permissions.verify_notes !== 'needs_approval'
            )
              throw Error('Wrong change')
            Object.assign(permissions, submitted.permissions)
            return Response.json({ ok: true })
          }
          return next(input, init)
        }
      }, base)
    },
    async (page) => {
      await openSettingsResult(page, 'Apps & extensions')
      await page.getByRole('button', { name: /Manage MCP servers/ }).click()
      await page.locator('summary').filter({ hasText: 'local-notes' }).click()
      const click = (name: string) => settingsButton(page, name).click()
      await click('Tool permissions')
      await click('Discover tools')
      const permission = page.getByLabel('Permission for verify_notes')
      await expect(permission).toHaveValue('always_allow')
      await page.getByLabel('Filter permissions').selectOption('blocked')
      await expect(page.getByText('No matching tools.')).toBeVisible()
      await page.getByLabel('Filter permissions').selectOption('')
      const everything = page.getByRole('switch', { name: 'All Tools' })
      await expect(everything).toBeChecked()
      const setAll = async (level: string) => {
        await page.getByRole('button', { name: 'Set permission for all tools' }).click()
        await page.getByRole('menuitem', { name: level, exact: true }).click()
      }
      await setAll('Auto-review')
      await expect(permission).toHaveValue('auto_review')
      await everything.click()
      await expect(permission).toHaveValue('blocked')
      await everything.click()
      await expect(permission).toHaveValue('auto_review')
      await setAll('Needs approval')
      await click('Review permissions (1)')
      await expect(page.getByText('Always allow → Needs approval')).toBeVisible()
      await page.screenshot({ path: info.outputPath('permission.png') })
      await click('Save permissions')
      await expect(page.getByText(/Tool permissions verified/)).toBeVisible()
      await expect(permission).toHaveValue('needs_approval')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: 'Tool permissions' })).toBeHidden()
    },
  )
})
