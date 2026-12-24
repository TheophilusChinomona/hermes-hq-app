import { accountAction, expect, jasper, test } from './support/fixture'

test('turning a connected app off names one Bot and is confirmed from its own row', async ({ hq: { page, server } }) => {
  let on = true
  const writes: unknown[] = []
  const original = server.answer.bind(server)
  server.answer = (profile, m, p) => {
    if (m === 'connectors.accounts')
      return { accounts: [{ connector: 'gmail', connection_id: 'demo', alias: 'work', label: 'Demo', active: true, status: 'active' }] }
    if (m === 'connectors.tools') return { connector: 'gmail', tools: [{ slug: 'read', name: 'View mail' }] }
    if (m === 'connectors.list')
      return { available: true, connectors: [{ connector: 'gmail', enabled: on, connected: true, connection_status: 'active' }] }
    if (m === 'connectors.policy.get') return { layers: [{ kind: 'member', revision: 'rev', body: { mode: 'unrestricted' } }] }
    if (m === 'connectors.policy.set') {
      writes.push(p.change)
      on = p.change.enabled
      return { revision: 'rev' }
    }
    return original(profile, m, p)
  }
  await jasper(page)
  await accountAction(page, 'Connect apps')
  await page.getByRole('button', { name: 'Manage Gmail' }).click()
  await page.getByRole('button', { name: 'Rename or reconnect accounts' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gmail · Nous accounts' })
  await dialog.getByRole('button', { name: /^Disable Gmail/ }).click()
  await expect(dialog.getByText('Turn Gmail off for @jasper? Your other Bots keep their own setting.')).toBeVisible()
  expect(writes).toEqual([])
  await dialog.getByRole('button', { name: 'Turn Off', exact: true }).click()
  await expect(dialog.getByText('Turned off for @jasper.')).toBeVisible()
  await dialog.getByRole('button', { name: /^Enable Gmail/ }).click()
  await dialog.getByRole('button', { name: 'Turn On', exact: true }).click()
  await expect(dialog.getByText('Turned on for @jasper.')).toBeVisible()
  expect(writes).toEqual([
    { type: 'connector', connector: 'gmail', enabled: false },
    { type: 'connector', connector: 'gmail', enabled: true },
  ])
})
