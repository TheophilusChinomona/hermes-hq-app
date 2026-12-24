import { jasper, test, expect } from './support/fixture'
test('Marketplace combines trusted catalogs, filters by tool and installs only after inspection', async ({
  hq: { page, app, server },
}, info) => {
  await app.evaluate(() => {
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (!['hermesagent.com', 'nousresearch.github.io', 'hermes-agent.nousresearch.com'].includes(url.hostname)) return next(input, init)
      if (url.pathname.endsWith('/plugins.json'))
        return Response.json([
          {
            name: 'beacon',
            repo: 'https://github.com/studio/beacon',
            maintainer: 'Fiona',
            tier: 'verified',
            capabilities: { providesTools: ['pulse'], requiresEnv: ['BEACON_KEY'] },
          },
        ])
      return Response.json([
        { name: 'Lighthouse', source: 'NVIDIA', author: 'Fiona', installIdentifier: 'studio/lighthouse' },
      ])
    }
  })
  const original = server.answer.bind(server)
  server.answer = (profile, method, p) => {
    if (method === 'plugins.manage' && p.action === 'inspect')
      return { ok: true, agent: true, sha: 'a'.repeat(40), agent_name: 'Beacon' }
    if (method === 'plugins.manage' && p.action === 'install')
      return { ok: p.catalog_name === 'beacon' && p.inspected_sha === 'a'.repeat(40) }
    if (method === 'skills.manage' && p.action === 'inspect')
      return { info: { name: 'Lighthouse', identifier: p.query, skill_md_preview: 'Example lighthouse.' } }
    return original(profile, method, p)
  }
  await jasper(page)
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('button', { name: 'Skills & Plugins', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Skills & Plugins' })
  await expect(d.getByRole('button', { name: 'Nous Research catalog' })).toHaveAttribute('aria-pressed', 'true')
  await expect(d.getByLabel('Install to Bot')).toHaveValue('jasper')
  await d.getByLabel('Search skills, plugins and authors').fill('Fiona')
  await expect(d.getByText('2 results')).toBeVisible()
  await expect(d.locator('.app-name .brand')).toHaveCount(2)
  await d.screenshot({ path: info.outputPath('nous-research.png'), scale: 'css' })
  await d.getByRole('button', { name: /Lighthouse/ }).click()
  await d.getByRole('button', { name: /Review skill for/ }).click()
  await expect(d.getByText('Example lighthouse.')).toBeVisible()
  await d.getByRole('button', { name: 'Back to Marketplace' }).click()
  await d.getByRole('button', { name: 'Back to catalog' }).click()
  await d.getByLabel('Catalog tag').selectOption('pulse')
  await expect(d.getByRole('button', { name: /Lighthouse/ })).toHaveCount(0)
  await d.getByRole('button', { name: /beacon/ }).click()
  await d.getByRole('button', { name: 'Review plugin' }).click()
  const installs = () =>
    server.calls.filter((c) => c.method === 'plugins.manage' && c.params.action === 'install')
  await expect(d.getByText(/Commit aaaa/)).toBeVisible()
  expect(installs()).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('catalog.png') })
  await d.getByRole('button', { name: 'Install Beacon' }).click()
  await expect(d.getByText(/Plugin installed for @jasper/)).toBeVisible()
  expect(installs()).toMatchObject([{ profile: 'jasper', params: { catalog_name: 'beacon', enable: true } }])
})
