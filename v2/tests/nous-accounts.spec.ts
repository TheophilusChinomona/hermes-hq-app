import { accountAction, expect, jasper, test } from './support/fixture'
test('named Nous accounts, tool grants and a shared disconnect retain the selected draft', async ({
  hq: { page, server, resize },
}, info) => {
  let alias = 'work',
    removed = false,
    disabled: string[] = []
  const original = server.answer.bind(server)
  server.answer = (profile, m, p) => {
    const row = {
      connector: 'gmail',
      connection_id: 'secret-reference',
      alias,
      label: 'Demo',
      active: true,
      status: 'active',
    }
    if (m === 'connectors.accounts')
      return { accounts: removed || !['default', 'jasper'].includes(profile) ? [] : [row] }
    if (m === 'connectors.accounts.rename') {
      alias = p.alias
      return { ...row, alias }
    }
    if (m === 'connectors.accounts.remove') {
      removed = true
      return { ...row, status: 'removed' }
    }
    if (m === 'connectors.tools')
      return {
        connector: 'gmail',
        tools: [
          { slug: 'read', name: 'View mail', facet: 'read' },
          { slug: 'remove', name: 'Remove mail' },
        ],
      }
    if (m === 'connectors.policy.get')
      return {
        layers: [
          {
            kind: 'member',
            revision: 'rev' + disabled.length,
            body: { mode: 'deny', tools: { gmail: disabled } },
          },
          { kind: 'org', body: { mode: 'deny', tools: { gmail: ['remove'] } } },
        ],
      }
    if (m === 'connectors.policy.set') {
      disabled = p.change.disabled_tools
      return { revision: 'rev' + disabled.length }
    }
    return original(profile, m, p)
  }
  await jasper(page)
  await page.locator('#composer').fill('Preserve on account change')
  await accountAction(page, 'Connect apps')
  await resize(520, 500)
  await page.getByRole('button', { name: 'Manage Gmail' }).click()
  await expect(page.locator('.app-hero')).toContainText('Connected as Demo')
  await expect(page.getByRole('button', { name: /What they can do/ })).toContainText('1 of 2 actions allowed')
  await page.getByRole('button', { name: 'Rename or reconnect accounts' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gmail · Nous accounts' })
  const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
  await click('Rename work')
  await dialog.getByLabel('Account name').fill('studio')
  await click('Save account name')
  await expect(dialog.getByText('Account renamed.')).toBeVisible()
  await dialog.getByRole('button', { name: /Manage tool permissions/ }).click()
  await expect(dialog.getByRole('switch', { name: 'Allow Remove mail' })).toBeDisabled()
  await dialog.getByRole('switch', { name: 'Allow View mail' }).click()
  await click('Review changes (1)')
  expect(disabled).toEqual([])
  await click('Save shared permissions')
  await expect(dialog.getByText(/access updated and verified/)).toBeVisible()
  expect(disabled).toEqual(['read'])
  await click('Disconnect studio')
  await expect(dialog.getByText(/@default, @jasper/)).toBeVisible()
  await dialog.screenshot({ path: info.outputPath('impact.png'), scale: 'css' })
  expect(removed).toBe(false)
  await click('Disconnect shared account')
  await expect(dialog.getByText('No accounts connected.')).toBeVisible()
  expect(removed).toBe(true)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Preserve on account change')
})
