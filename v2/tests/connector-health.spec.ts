import { test, expect, jasper } from './support/fixture'
test('More routes a connector alert to the affected Bot and requires a separate test confirmation', async ({
  hq: { page, server },
}, info) => {
  const original = server.answer.bind(server)
  server.answer = (profile, method, q) => {
    if (method === 'mcp.servers.list')
      return {
        servers:
          profile === 'jasper'
            ? [
                {
                  name: 'local-notes',
                  enabled: true,
                  auth: 'oauth',
                  oauth_tokens_present: false,
                  source: 'config',
                },
              ]
            : [],
      }
    if (method === 'mcp.servers.status' && profile !== 'jasper') return { servers: [] }
    return original(profile, method, q)
  }
  await jasper(page)
  // The count shows without opening More.
  const more = page.locator('.place-bar').getByRole('button', { name: 'More', exact: true })
  await expect(more).toHaveAttribute('data-updates', '1', { timeout: 15_000 })
  await expect(more).toHaveAttribute('aria-description', '1 connector needs attention')
  await expect(more).not.toHaveAttribute('data-waiting')
  await more.click()
  await page.getByRole('button', { name: '1 connector needs attention' }).click()
  await expect(page.locator('.agent-top h2')).toHaveText('Connector health')
  await page.getByLabel('Filter by status').selectOption('sign-in')
  await expect(page.getByText(/Sign-in required · Command/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('health.png'), scale: 'css' })
  await page.getByRole('button', { name: /Open Server account to sign in/ }).click()
  const testServer = page.getByRole('button', { name: 'Test connection', exact: true })
  await expect(testServer).toBeVisible()
  await testServer.click()
  await expect(page.getByRole('button', { name: 'Connect and test' })).toBeDisabled()
  expect(server.calls.filter((c) => c.method === 'mcp.servers.test')).toHaveLength(0)
})
