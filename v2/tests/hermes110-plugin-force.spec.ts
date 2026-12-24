import { accountAction, expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })
const refusal = (action: string) =>
  Object.assign(new Error(`Cannot ${action} plugin 'studio' while it is running profile 'wren' elsewhere. Turn it off for profile 'wren' first, or pass --force.`), { code: 5026 })

test('a plugin that runs a Bot elsewhere is only turned off after a second confirmation', async ({ hq: { page, server } }, info) => {
  const answer = server.answer.bind(server)
  const sent: unknown[] = []
  server.answer = (profile, method, p) => {
    if (method === 'plugins.manage' && p.action === 'toggle') {
      sent.push(p.force)
      if (!p.force) throw refusal('disable')
    }
    return answer(profile, method, p)
  }
  await jasper(page)
  await accountAction(page, 'Advanced Bot settings')
  const d = page.getByRole('dialog', { name: 'Settings', exact: true })
  const button = (name: string) => d.getByRole('button', { name, exact: true })
  await d.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('button', { name: 'Apps & extensions', exact: true }).click()
  await d.getByText('Studio Export', { exact: false }).first().click()
  await button('Plugin settings').click()
  await button('Disable plugin').click()
  await button('Confirm plugin change').click()
  await expect(d.getByRole('alert')).toContainText("running profile 'wren' elsewhere")
  await expect(d.getByRole('alert')).not.toContainText('--force')
  await d.screenshot({ path: info.outputPath('refused.png'), scale: 'css' })
  await button('Turn Off Anyway').click()
  await expect(button('Enable plugin')).toBeVisible()
  expect(sent).toEqual([undefined, true])
})
