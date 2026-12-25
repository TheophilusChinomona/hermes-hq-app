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

test('Quick Choices and All Tools fill the review without saving anything', async ({
  hq: { page, server },
}) => {
  let disabled: string[] = []
  const original = server.answer.bind(server)
  server.answer = (profile, m, p) => {
    if (m === 'connectors.accounts')
      return {
        accounts: [
          {
            connector: 'gmail',
            connection_id: 'demo',
            alias: 'work',
            label: 'Demo',
            active: true,
            status: 'active',
          },
        ],
      }
    if (m === 'connectors.tools')
      return {
        connector: 'gmail',
        tools: [
          { slug: 'list', name: 'View mail', facet: 'read' },
          { slug: 'send', name: 'Send mail', facet: 'write' },
          { slug: 'erase', name: 'Erase mail', facet: 'destructive' },
          { slug: 'old', name: 'Old search', facet: 'write', deprecated: true },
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
        ],
      }
    if (m === 'connectors.policy.set') {
      disabled = p.change.disabled_tools
      return { revision: 'rev' + disabled.length }
    }
    return original(profile, m, p)
  }
  await jasper(page)
  await accountAction(page, 'Connect apps')
  await page.getByRole('button', { name: 'Manage Gmail' }).click()
  await page.getByRole('button', { name: 'Rename or reconnect accounts' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gmail · Nous accounts' })
  await dialog.getByRole('button', { name: /Manage tool permissions/ }).click()
  const tool = (name: string) => dialog.getByRole('switch', { name, exact: true })
  const quick = async (name: string) => {
    await dialog.getByRole('button', { name: 'Quick Choices' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await expect(tool('All Tools')).toBeChecked()
  await quick('Read Only')
  await expect(tool('All Tools')).not.toBeChecked()
  await expect(tool('Allow View mail')).toBeChecked()
  await expect(tool('Allow Send mail')).not.toBeChecked()
  await expect(tool('Allow Erase mail')).not.toBeChecked()
  await expect(tool('Allow Old search')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Show 1 Deprecated' }).click()
  await expect(tool('Allow Old search')).toBeChecked()
  await quick('Everything On')
  await expect(tool('All Tools')).toBeChecked()
  await tool('All Tools').click()
  await expect(dialog.getByRole('button', { name: 'Review changes (3)' })).toBeEnabled()
  await quick('Turn Off Destructive')
  await dialog.getByLabel('Filter Nous tools').fill('mail')
  await expect(tool('All Tools')).toHaveCount(0)
  expect(disabled).toEqual([])
  await dialog.getByRole('button', { name: 'Review changes (1)' }).click()
  await dialog.getByRole('button', { name: 'Save shared permissions' }).click()
  await expect(dialog.getByText(/access updated and verified/)).toBeVisible()
  expect(disabled).toEqual(['erase'])
})

test('a rules conflict offers their version or mine, and organization locks link to their admin page', async ({
  hq: { page, server },
}) => {
  let disabled: string[] = [],
    revision = 1
  const original = server.answer.bind(server)
  server.answer = (profile, m, p) => {
    if (m === 'connectors.accounts')
      return {
        accounts: [
          {
            connector: 'gmail',
            connection_id: 'demo',
            alias: 'work',
            label: 'Demo',
            active: true,
            status: 'active',
          },
        ],
      }
    if (m === 'connectors.tools')
      return {
        connector: 'gmail',
        tools: [
          { slug: 'list', name: 'View mail', facet: 'read' },
          { slug: 'send', name: 'Send mail', facet: 'write' },
          { slug: 'erase', name: 'Erase mail', facet: 'destructive', hints: ['danger'] },
        ],
      }
    if (m === 'connectors.policy.get')
      return {
        layers: [
          { kind: 'member', revision: 'rev' + revision, body: { mode: 'deny', tools: { gmail: disabled } } },
          { kind: 'org', revision: 'org', body: { mode: 'unrestricted', tags: { disable: ['danger'] } } },
        ],
      }
    if (m === 'connectors.policy.set') {
      disabled = p.change.disabled_tools
      return { revision: 'rev' + ++revision }
    }
    return original(profile, m, p)
  }
  await jasper(page)
  await accountAction(page, 'Connect apps')
  await page.getByRole('button', { name: 'Manage Gmail' }).click()
  await page.getByRole('button', { name: 'Rename or reconnect accounts' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gmail · Nous accounts' })
  const tool = (name: string) => dialog.getByRole('switch', { name, exact: true })
  const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
  await dialog.getByRole('button', { name: /Manage tool permissions/ }).click()
  await expect(
    dialog.getByRole('button', { name: /Your organisation turned 1 tool off.*Open the Connectors Admin/ }),
  ).toBeVisible()
  await expect(dialog.getByText('Destructive · off by your organisation')).toBeVisible()
  await tool('Allow View mail').click()
  await click('Review changes (1)')
  // Someone else turns Send mail off before this save.
  disabled = ['send']
  revision++
  await click('Save shared permissions')
  await expect(dialog.getByRole('alertdialog')).toContainText('They turned off 1 tool you have on')
  expect(disabled).toEqual(['send'])
  await click('Keep editing')
  await expect(tool('Allow View mail')).not.toBeChecked()
  await expect(tool('Allow Send mail')).toBeChecked()
  // A change to another app moves the shared revision only. My edits still survive it.
  revision++
  await click('Review changes (2)')
  await click('Save shared permissions')
  await expect(dialog.getByRole('alertdialog')).toBeVisible()
  await click('Keep editing')
  disabled = ['send', 'list']
  revision++
  await click('Review changes (2)')
  await click('Save shared permissions')
  await click('Reload Their Version')
  await expect(tool('Allow View mail')).not.toBeChecked()
  await expect(tool('Allow Send mail')).not.toBeChecked()
  await tool('Allow View mail').click()
  disabled = []
  revision++
  await click('Review changes (1)')
  await click('Save shared permissions')
  await click('Save Over Their Version')
  await expect(dialog.getByText(/access updated and verified/)).toBeVisible()
  expect(disabled).toEqual(['send'])
})
