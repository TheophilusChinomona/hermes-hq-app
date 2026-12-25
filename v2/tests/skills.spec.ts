import { expect, jasper, test } from './support/fixture'

test('one skill switch follows the Bot’s saved state and preserves the current draft', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  let enabled = false
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const result = answer(profile, method, params)
    if (params.name === 'jasper') {
      if (method === 'profiles.configure' && params.disabled_skills)
        enabled = !params.disabled_skills.includes('calendar')
      if (method === 'profiles.describe')
        return { ...(result as object), skills: [{ name: 'calendar', enabled }] }
    }
    return result
  }
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Skills', exact: true }).click()
  const apps = page.getByRole('dialog', { name: 'Skills', exact: true })
  const calendar = apps.locator('.app-name').filter({ hasText: 'calendar' })
  await expect(calendar).toContainText('Disabled for Jasper (@jasper)')
  // Details are extra. When Hermes can't send them the list still works, and says so.
  await expect(apps.getByText('Couldn’t load what these skills do.')).toBeVisible()
  await calendar.press('Enter')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const toggle = apps.getByRole('switch')
  const start = apps.getByRole('button', { name: 'Start a message' })
  await expect(toggle).toHaveCount(1)
  await expect(toggle).toHaveAccessibleName('Enable calendar for Jasper')
  await expect(toggle).not.toBeChecked()
  await expect(apps).toContainText('Disabled for Jasper (@jasper)')
  await expect(start).toHaveCount(0)
  await toggle.press('Space')
  await expect(toggle).toBeChecked()
  await expect(apps).toContainText('Enabled for Jasper (@jasper)')
  expect(server.calls.filter((c) => c.method === 'profiles.configure').map((c) => c.params)).toEqual([
    { name: 'jasper', disabled_skills: [] },
  ])
  await start.click()
  await expect(draft).toHaveValue('Keep this draft\nUse the calendar skill to ')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('Skills from a group names the default Bot before any change and keeps the group draft', async ({
  hq: { page, server },
}) => {
  await page.getByRole('button', { name: 'Create chat or group' }).click()
  await page.getByRole('menuitem', { name: 'New group chat' }).click()
  await page.getByLabel('Group name').fill('Studio')
  await page.locator('.group-editor').getByRole('button', { name: 'Jasper', exact: true }).click()
  await page.getByRole('button', { name: 'Create group' }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Studio')
  await page.locator('#composer').fill('For the group')
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Skills', exact: true })
    .click()
  const apps = page.locator('.apps-dialog')
  await expect(apps.locator('.app-name').filter({ hasText: 'calendar' })).toContainText(
    'Disabled for Hermes (@default)',
  )
  expect(server.calls.some((c) => c.method === 'profiles.configure')).toBe(false)
  await apps.getByRole('switch', { name: 'Enable calendar for Hermes' }).click()
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'profiles.configure').map((c) => c.params))
    .toEqual([{ name: 'default', disabled_skills: [] }])
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Studio')
  await expect(page.locator('#composer')).toHaveValue('For the group')
})
