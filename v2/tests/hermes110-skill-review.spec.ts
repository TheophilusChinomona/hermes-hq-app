import { expect, jasper, test } from './support/fixture'
import { Refused, services } from './support/services'

test.use({ withAgent: true })
test('a skill can be read and scanned before it is installed', async ({ hq: { page, server, app } }, info) => {
  await app.evaluate(() => {
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const { hostname, pathname } = new URL(input instanceof Request ? input.url : input)
      if (!['hermesagent.com', 'nousresearch.github.io', 'hermes-agent.nousresearch.com'].includes(hostname)) return next(input, init)
      return Response.json(pathname.endsWith('/plugins.json') ? [] : ['lamp', 'desk', 'gone'].map((name) =>
        ({ name, source: 'NVIDIA', author: 'Studio', installIdentifier: 'studio/' + name })))
    }
  })
  const preview = (name: string) => ({
    name, identifier: 'studio/' + name, description: 'Example ' + name, source: 'github', trust_level: 'community',
    repo: 'studio/tools', tags: ['home'], skill_md: '# How to use ' + name, files: ['SKILL.md', 'run.sh'],
  })
  services(server, ({ path, query }) => {
    const name = query.get('identifier')?.replace('studio/', '') ?? ''
    if (path === '/api/skills/hub/preview') return name === 'gone' ? new Refused(409, 'This skill was revoked by its registry.') : preview(name)
    if (path === '/api/skills/hub/scan')
      return name === 'lamp'
        ? { policy: 'block', policy_reason: 'Dangerous for a community source.', findings: [
          { severity: 'critical', category: 'remote_code', file: 'run.sh', line: 4, description: 'Downloads and runs a script' }] }
        : { policy: 'ask', policy_reason: 'One finding.', findings: [{ severity: 'low', category: 'big_file', file: 'SKILL.md', description: 'Large file' }] }
  })
  const answer = server.answer.bind(server)
  const installs: unknown[] = []
  server.answer = (profile, method, p) => {
    if (method === 'skills.manage' && p.action === 'install') {
      installs.push(p.query)
      return { installed: true, name: 'desk' }
    }
    return answer(profile, method, p)
  }
  await jasper(page)
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('button', { name: 'Skills & Plugins', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Skills & Plugins' })
  const open = async (name: string) => {
    await d.getByRole('button', { name: new RegExp('^' + name) }).click()
    await d.getByRole('button', { name: /Review skill for/ }).click()
  }
  const back = async () => {
    await d.getByRole('button', { name: 'Back to Marketplace' }).click()
    await d.getByRole('button', { name: 'Back to catalog' }).click()
  }
  const install = d.getByRole('button', { name: 'Install for @jasper' })
  await open('lamp')
  await expect(d.getByRole('region', { name: 'Instructions' })).toContainText('How to use lamp')
  await d.getByRole('button', { name: /Files/ }).click()
  await expect(d.locator('.skill-files')).toHaveText('SKILL.md\nrun.sh')
  await expect(d.getByText('Downloads and runs a script')).toBeVisible()
  await expect(d.getByRole('alert')).toContainText('Dangerous for a community source.')
  await expect(install).toBeDisabled()
  await d.screenshot({ path: info.outputPath('blocked.png'), scale: 'css' })
  await back()
  await open('gone')
  await expect(d.getByRole('alert')).toHaveText('This skill was revoked by its registry.')
  await expect(install).toHaveCount(0)
  await back()
  await open('desk')
  await install.click()
  expect(installs).toEqual([])
  await d.getByRole('button', { name: 'Install Anyway' }).click()
  await expect(d.getByRole('button', { name: 'View installed skills' })).toBeVisible()
  expect(installs).toEqual(['studio/desk'])
})

test('a revoked skill says so and can be uninstalled', async ({ hq: { page, server } }, info) => {
  let skills: Record<string, unknown>[] = [
    { name: 'lamp', enabled: false, provenance: 'hub', revoked: 'Withdrawn by its registry. Uninstall it.' },
    { name: 'calendar', enabled: true, provenance: 'bundled' },
  ]
  const calls = services(server, ({ path, method }) => {
    if (path === '/api/skills') return { skills, items: skills }
    if (path === '/api/skills/hub/uninstall' && method === 'POST') return { name: 'skills-uninstall' }
    if (path === '/api/actions/skills-uninstall/status') {
      skills = skills.filter((s) => s.name !== 'lamp')
      return { running: false, exit_code: 0, lines: [] }
    }
  })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, p) => method === 'profiles.describe' && p.name === 'jasper'
    ? { ...(answer(profile, method, p) as object), skills: skills.map(({ name, enabled }) => ({ name, enabled })) }
    : answer(profile, method, p)
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Skills', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Skills', exact: true })
  await expect(d.locator('.revoked-badge')).toHaveCount(1)
  await d.locator('.app-name').filter({ hasText: 'lamp' }).click()
  await expect(d.getByRole('note')).toHaveText('Withdrawn by its registry. Uninstall it.')
  await expect(d.getByText('Use this skill')).toHaveCount(0)
  await d.screenshot({ path: info.outputPath('revoked.png'), scale: 'css' })
  await d.getByRole('button', { name: 'Uninstall', exact: true }).click()
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  await d.getByRole('button', { name: 'Uninstall', exact: true }).click()
  await expect(d.locator('.app-name')).toHaveCount(1)
  expect(calls.filter((c) => c.method === 'POST').map((c) => [c.profile, c.body])).toEqual([['jasper', { name: 'lamp' }]])
})
