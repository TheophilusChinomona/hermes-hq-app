import { test, expect, jasper } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'

test.use({ withWorkspace: true })

test('read-only gateway Bot menus omit New chat and leave the other gateway’s draft unchanged', async ({ hq }) => {
  const studio = await gateway(false, true)
  try {
    await jasper(hq.page)
    await hq.page.locator('#composer').fill('Local sample notes')
    const remote = await openStudio(hq, studio)
    await remote.getByRole('button', { name: 'Show sidebar', exact: true }).click()
    const nova = remote.locator('.bot-button[data-profile="main"]')
    await expect(nova).toBeVisible()
    await nova.click({ button: 'right' })
    await expect(remote.getByRole('menuitem', { name: 'Bot Info', exact: true })).toBeVisible()
    await expect(remote.getByRole('menuitem', { name: /New chat/ })).toHaveCount(0)
    await remote.keyboard.press('Escape')
    await expect(hq.page.locator('#composer')).toHaveValue('Local sample notes')
    expect(studio.calls.filter(c => c.method === 'chat.send')).toHaveLength(0)
  } finally { studio.close() }
})

test('linked Bot menus do not advertise the local-only new-chat action', async ({ hq: { page } }) => {
  const studio = await gateway(false)
  try {
    await jasper(page)
    await page.locator('#composer').fill('Keep the local draft')
    await page.evaluate(address => window.hq.call('openClawAdd', {
      address, name: 'Print shop', method: 'token', secret: 'fictional-token', stayInPicker: true,
    }), studio.address)
    await page.getByRole('button', { name: 'Create chat or group', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add Bots from gateways', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Add Bots from gateways' })
    await picker.getByRole('switch', { name: /All Bots from Print shop/ }).click()
    await picker.getByRole('button', { name: 'Done', exact: true }).click()
    const maple = page.getByTitle('Maple · @maple · Print shop', { exact: true })
    await expect(maple).toBeVisible()
    await maple.click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: /^Bot Info Opens in Print shop$/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /New chat/ })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Chat history', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep the local draft')
  } finally { studio.close() }
})

test.describe('Hermes read-only access', () => {
  test.use({ withWorkspace: false })
  test('local Hermes Bot menus omit New chat after enabling read-only access', async ({ hq: { page } }) => {
    await jasper(page)
    await page.locator('#composer').fill('Keep the Hermes draft')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('button', { name: 'Gateways', exact: true }).click()
    await page.getByRole('switch', { name: 'Read-only gateway' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled()
    await page.locator('.bot-button[data-profile="atlas"]').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Bot Info', exact: true })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /New chat/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep the Hermes draft')
  })
})
