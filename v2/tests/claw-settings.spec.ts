import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
test('OpenClaw management reviews a private provider key and changes speech, search and approvals in scope', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(45000)
  const studio = await gateway(false)
  try {
    let phrases = ['Hey studio']
    Object.assign(studio.methods, {
      'config.get': () => ({
        sourceConfig: { agents: { defaults: { model: { primary: 'studio/ink' } } } },
        hash: 'v1',
      }),
      'config.patch': () => ({ ok: true, hash: 'v2' }),
      'models.authStatus': () => ({
        providers: [{ provider: 'studio', displayName: 'Studio AI', status: 'ready' }],
      }),
      'models.authSetApiKey': () => ({ ok: true }),
      'webSearch.status': () => ({
        provider: 'studio',
        providers: [{ id: 'studio', available: true }],
        enabled: true,
        route: { kind: 'managed', testable: true },
      }),
      'webSearch.test': () => ({
        status: 'ok',
        results: [{ title: 'Ink catalog', url: 'https://example.org/ink' }],
      }),
      'tts.status': () => ({ provider: 'studio', auto: 'off' }),
      'voicewake.get': () => ({ triggers: phrases }),
      'voicewake.set': ({ triggers }: { triggers: string[] }) => {
        phrases = triggers
        return { triggers }
      },
      'exec.approvals.get': () => ({
        exists: true,
        hash: 'p1',
        file: { defaults: { ask: 'on-miss' }, agents: { maple: { allowlist: [] } } },
      }),
      'exec.approvals.set': () => ({ ok: true }),
      'exec.approval.list': () => ({
        items: [
          { id: 'cmd1', request: { command: 'print sample' }, allowedDecisions: ['deny', 'allow-once'] },
        ],
      }),
    })
    const page = await openStudio(hq, studio, true)
    const called = (name: string) => studio.calls.filter((c) => c.method === name)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const click = (name: string) => button(name).click()
    const view = (section: string) => page.getByLabel('OpenClaw section').selectOption(section)
    expect(studio.auth[0].scopes).toContain('operator.admin')
    await click('Search')
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Model providers')
    await search.press('Enter')
    await expect(page.locator('.claw-item').getByText('Studio AI', { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('providers.png') })
    await click('Set API key')
    const secret = page.getByLabel('Provider API key')
    await secret.fill('fictional-secret')
    await secret.press('Enter')
    await expect(page.getByText('Provided privately')).toBeVisible()
    expect(await page.locator('body').textContent()).not.toContain('fictional-secret')
    expect(called('models.authSetApiKey')).toHaveLength(0)
    await click('Set API key')
    await expect
      .poll(() => called('models.authSetApiKey')[0]?.params)
      .toEqual({ agentId: 'main', provider: 'studio', apiKey: 'fictional-secret' })
    await expect(page.getByText('Provider key submitted.')).toBeVisible()
    await view('speech')
    await click('Edit wake words')
    await page.getByLabel('Wake phrases').fill('Hello studio\nStart a chat')
    await click('Review changes')
    await click('Edit wake words')
    await expect.poll(() => phrases).toEqual(['Hello studio', 'Start a chat'])
    await view('search')
    await click('Test search')
    await page.getByLabel('Search query').fill('Blue ink')
    await click('Review changes')
    await click('Test search')
    await expect(page.getByText('Ink catalog')).toBeVisible()
    await expect
      .poll(() => called('webSearch.test')[0]?.params)
      .toEqual({ agentId: 'main', query: 'Blue ink' })
    await view('approvals')
    await click('Edit approval rules')
    await page.getByLabel('Ask before running').selectOption('always')
    await click('Review changes')
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('policy.png') })
    await click('Edit approval rules')
    await expect
      .poll(() => called('exec.approvals.set')[0]?.params)
      .toMatchObject({
        baseHash: 'p1',
        file: { defaults: { ask: 'always' }, agents: { maple: { allowlist: [] } } },
      })
    await view('decisions')
    await expect(button('Always allow')).toHaveCount(0)
    await click('Deny')
    await expect(page.getByText('Review · Deny')).toBeVisible()
    await click('Deny')
    await expect
      .poll(() => called('approval.resolve')[0]?.params)
      .toEqual({ id: 'cmd1', kind: 'exec', decision: 'deny' })
  } finally {
    studio.close()
  }
})
