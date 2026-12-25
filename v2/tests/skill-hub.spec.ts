import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'

test.use({ withAgent: true })
test('hub skills can be updated together and uninstalled, bundled ones cannot', async ({
  hq: { page, server },
}, info) => {
  let skills = [
    { name: 'calendar', provenance: 'bundled' },
    { name: 'print', provenance: 'hub' },
  ]
  let updates = [{ name: 'print', identifier: 'demo/print', source: 'demo' }]
  let polls = 0
  let finish = false
  let broken = true
  const calls = services(server, ({ path, method }) => {
    if (path === '/api/skills') return { skills }
    if (path === '/api/skills/hub/updates') return { updates }
    if (path === '/api/skills/hub/update' && method === 'POST') return { name: 'skills-update' }
    if (path === '/api/skills/hub/uninstall' && method === 'POST') return { name: 'skills-uninstall' }
    if (path === '/api/actions/skills-update/status') {
      polls++
      if (!finish) return { running: true }
      if (broken) return { running: false, exit_code: 1, lines: ['demo/print moved'] }
      updates = []
      return { running: false, exit_code: 0, lines: [] }
    }
    if (path === '/api/actions/skills-uninstall/status') {
      skills = skills.filter((skill) => skill.name !== 'print')
      return { running: false, exit_code: 0, lines: [] }
    }
  })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'profiles.describe' && params.name === 'jasper'
      ? {
          ...(answer(profile, method, params) as object),
          skills: skills.map(({ name }) => ({ name, enabled: true })),
        }
      : answer(profile, method, params)
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Skills', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Skills', exact: true })
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const posts = () =>
    calls
      .filter((call) => call.method === 'POST' && call.path.startsWith('/api/skills'))
      .map((call) => [call.profile, call.path, call.body])
  await expect(dialog.locator('.app-name')).toHaveCount(2)
  expect(calls.some((call) => call.path === '/api/skills/hub/updates')).toBe(false)
  await button('Check for Updates').click()
  await expect(dialog.getByText('Updates Available', { exact: true })).toBeVisible()
  await dialog.screenshot({ path: info.outputPath('updates.png'), scale: 'css' })
  expect(posts()).toEqual([])
  await button('Update All').click()
  // A running update, and how it ends, outlives a visit to a skill.
  await dialog.locator('.app-name').filter({ hasText: 'calendar' }).click()
  await button('Back to skills').click()
  await expect(dialog.getByText('Updating skills…')).toBeVisible()
  await dialog.locator('.app-name').filter({ hasText: 'calendar' }).click()
  finish = true
  await expect.poll(() => polls).toBeGreaterThan(1)
  await button('Back to skills').click()
  await expect(dialog.getByRole('alert')).toHaveText('Couldn’t Update Skills demo/print moved')
  broken = false
  await dialog.getByLabel('Search skills').fill('print')
  await expect(button('Update All')).toHaveCount(0)
  await button('Clear search').click()
  await button('Update All').click()
  await expect(dialog.getByText('Skills updated for new chats.')).toBeVisible()
  await button('Check for Updates').click()
  await expect(dialog.getByText('All skills are up to date.')).toBeVisible()
  await dialog.locator('.app-name').filter({ hasText: 'calendar' }).click()
  await expect(button('Back to skills')).toBeVisible()
  await expect.poll(() => calls.some((call) => call.path === '/api/skills')).toBe(true)
  await expect(button('Uninstall')).toHaveCount(0)
  await button('Back to skills').click()
  await dialog.locator('.app-name').filter({ hasText: 'print' }).click()
  await button('Uninstall').click()
  await expect(dialog.getByText('Uninstall print?')).toBeVisible()
  await button('Cancel').click()
  expect(posts()).toHaveLength(2)
  await button('Uninstall').click()
  await dialog.screenshot({ path: info.outputPath('uninstall.png'), scale: 'css' })
  await dialog.locator('.skill-uninstall').getByRole('button', { name: 'Uninstall', exact: true }).click()
  await expect(dialog.locator('.app-name')).toHaveCount(1)
  expect(posts()).toEqual([
    ['jasper', '/api/skills/hub/update', {}],
    ['jasper', '/api/skills/hub/update', {}],
    ['jasper', '/api/skills/hub/uninstall', { name: 'print' }],
  ])
})
