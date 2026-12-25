import { test, expect, jasper } from './support/fixture'
test('coding chat import previews one profile and requires an explicit import', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, p) => {
    if (method === 'session.foreign.list')
      return {
        host: 'Studio',
        sessions: [{ id: 'a', label: 'Codex', source: 'codex', title: 'Printer setup' }],
      }
    if (method === 'session.foreign.preview')
      return { messages: [{ role: 'user', content: 'Adjust margins' }] }
    if (method === 'session.foreign.import') return { session_id: 'jasper-paper' }
    return answer(profile, method, p)
  }
  await jasper(page)
  await resize(520, 500)
  await page.locator('#composer').fill('Unsent review')
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('button', { name: 'Import Sessions', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import Sessions' })
  await dialog.getByRole('button', { name: /Printer setup/ }).click()
  await expect(dialog).toContainText('Adjust margins')
  const writes = () => server.calls.filter((c) => c.method === 'session.foreign.import')
  expect(writes()).toHaveLength(0)
  await dialog.getByRole('button', { name: 'Import into @jasper' }).click()
  await expect(dialog).toContainText('Open imported chat')
  expect(writes()).toMatchObject([{ profile: 'jasper', params: { id: 'a' } }])
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Unsent review')
})
test('Spawn Tree groups helpers by owning chat without sending a message', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  server.threads.set('jasper-side', [])
  server.titles.set('jasper-side', 'Print proofs')
  server.answer = (profile, method, p) =>
    method === 'delegation.status'
      ? {
          active:
            profile === 'jasper'
              ? [
                  { subagent_id: 'one', goal: 'Printer setup', owner_agent_session_id: 'jasper-side' },
                  { subagent_id: 'two', parent_id: 'one', goal: 'Adjust margins' },
                ]
              : [],
        }
      : answer(profile, method, p)
  await jasper(page)
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('button', { name: 'Spawn Tree', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Spawn Tree' })
  await expect(dialog).toContainText('Print proofs')
  await expect(dialog).not.toContainText('jasper-side')
  await expect(dialog).toContainText('Adjust margins')
  await dialog.getByLabel('Monitor Bots').selectOption('jasper')
  await expect(dialog).toContainText('Printer setup')
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text
    }
  })
  const helper = dialog.getByRole('button', { name: /Adjust margins/ })
  await helper.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Open Chat' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Copy Task' }).click()
  await expect.poll(() => page.evaluate(() => document.body.dataset.copied)).toBe('Adjust margins')
  await helper.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Copy Task' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('Marketplace inspects a selected skill before requesting installation', async ({
  hq: { page, server, app },
}) => {
  const original = server.answer.bind(server)
  await app.evaluate(() => {
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) =>
      ['hermesagent.com', 'nousresearch.github.io', 'hermes-agent.nousresearch.com'].includes(
        new URL(input instanceof Request ? input.url : input).hostname,
      )
        ? Response.json([])
        : next(input, init)
  })
  server.answer = (profile, method, p) => {
    const skill = { identifier: 'demo/print', name: 'Print', description: 'Printer help' }
    if (method === 'skills.manage') {
      if (p.action === 'browse') return { items: [skill] }
      if (p.action === 'inspect') return { info: { ...skill, skill_md_preview: 'Review margins.' } }
      if (p.action === 'install') return { installed: true, name: 'Print' }
    }
    return original(profile, method, p)
  }
  await jasper(page)
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('button', { name: 'Skills & Plugins', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Skills & Plugins' })
  await expect(dialog.getByText('Skill catalog unavailable.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Gateway skills', exact: true }).click()
  await dialog.getByRole('button', { name: /Print/ }).click()
  await expect(dialog).toContainText('Review margins.')
  const writes = () =>
    server.calls.filter((c) => c.method === 'skills.manage' && c.params.action === 'install')
  expect(writes()).toHaveLength(0)
  await dialog.getByRole('button', { name: 'Install for @jasper' }).click()
  await expect(dialog).toContainText('View installed skills')
  expect(writes()).toMatchObject([{ profile: 'jasper', params: { query: 'demo/print' } }])
})
