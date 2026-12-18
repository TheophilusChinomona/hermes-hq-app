import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'
test.use({ withAgent: true })

test('a confirmed handle change reopens the same chat and preserves text drafts and pins across a reload', async ({
  hq: { page, server, resize },
}, info) => {
  test.setTimeout(120000)
  const row = server.profiles.find((p) => p.name === 'jasper')!
  row.ui_meta['hermes-bots'].pinned = true
  row.canonical_session = { id: 'jasper-main' }
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    answer(profile === 'paper-studio' && method.startsWith('session.') ? 'jasper' : profile, method, params)
  const calls = services(server, ({ path, method, body }) => {
    if (method !== 'PATCH' || path !== '/api/profiles/jasper' || body.new_name !== 'paper-studio') return 404
    row.name = 'paper-studio'
    return { ok: true, name: row.name, path: row.path }
  })
  await jasper(page)
  const draft = page.locator('#composer')
  const messages = await page.locator('.message').allInnerTexts()
  await draft.fill('Keep this draft in the studio.')
  const edit = async () => {
    await page.locator('[data-profile=jasper]').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit Bot', exact: true }).press('Enter')
    await page.getByRole('button', { name: 'Change handle…', exact: true }).click()
  }
  await edit()
  const dialog = page.getByRole('dialog', { name: 'Change handle for Jasper' })
  const handle = dialog.getByLabel('New handle')
  await expect(handle).toBeFocused()
  const submit = dialog.getByRole('button', { name: 'Change handle', exact: true })
  await handle.fill('default')
  await expect(submit).toBeDisabled()
  await handle.fill('scout')
  await expect(dialog.getByRole('alert')).toContainText('already')
  await handle.fill('paper-studio')
  await expect(submit).toBeDisabled()
  await dialog.getByLabel('Type jasper to confirm').fill('Jasper')
  await expect(submit).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel' }).press('Enter')
  const changes = () => calls.filter((r) => r.method === 'PATCH' && r.path.startsWith('/api/profiles/'))
  expect(changes()).toHaveLength(0)
  await edit()
  await handle.fill('paper-studio')
  await dialog.getByLabel('Type jasper to confirm').fill('jasper')
  await resize(520, 500)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(submit).toBeInViewport()
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('change-handle-' + colorScheme + '.png'), scale: 'css' })
  }
  await submit.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(draft).toHaveValue('Keep this draft in the studio.')
  await expect(page.locator('.message')).toHaveCount(messages.length)
  expect(await page.locator('.message').allInnerTexts()).toEqual(messages)
  expect(changes()).toHaveLength(1)
  expect(changes()[0]).toMatchObject({
    profile: 'jasper',
    path: '/api/profiles/jasper',
    body: { new_name: 'paper-studio' },
  })
  await resize(1120, 815)
  await page.reload()
  await expect(page.locator('[data-profile=paper-studio]').first()).toBeVisible()
  await expect(page.locator('[data-profile=jasper]')).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this draft in the studio.')
  await expect(page.locator('.message')).toHaveCount(messages.length)
  expect(await page.evaluate(() => localStorage.getItem('hq.draft:jasper::'))).toBeNull()
  expect(
    server.calls.some(
      (c) =>
        c.profile === 'paper-studio' &&
        c.method === 'session.resume' &&
        c.params.session_id === 'jasper-main',
    ),
  ).toBe(true)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  expect(changes()).toHaveLength(1)
})
