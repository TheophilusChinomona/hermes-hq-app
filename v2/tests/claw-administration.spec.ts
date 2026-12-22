import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'

test('OpenClaw administration keeps secrets private, uses fresh pairing names, preserves drafts and follows live logs', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    let device = 'Print station',
      revision = 1,
      cursor = 1
    const secret = 'fictional-vault-value'
    Object.assign(studio.methods, {
      'device.pair.list': () => ({
        paired: [
          {
            deviceId: 'printer',
            displayName: device,
            tokens: [{ role: 'operator', token: secret }],
            platform: 'macOS',
          },
        ],
      }),
      'device.token.rotate': () => ({ tokenDelivery: 'withheld-cross-device' }),
      'device.pair.rename': ({ label }: { label: string }) => {
        device = label
        return { ok: true }
      },
      'node.list': () => ({
        nodes: [{ nodeId: 'printer', displayName: device, platform: 'macOS', connected: true, paired: true }],
      }),
      'secrets.store.list': () => ({
        entries: [{ name: 'PRINT_KEY', kind: 'secret', value: secret, allowedHosts: ['ink.example.org'] }],
      }),
      'secrets.store.set': () => ({ ok: true }),
      'config.get': () => ({
        hash: 'abc',
        sourceConfig: { gateway: { token: secret }, tools: { codeMode: { enabled: true } } },
      }),
      'config.patch': () => ({ ok: true, hash: 'def' }),
      'users.self': () => ({ profile: { id: 'alex', displayName: 'Alex', role: 'member' } }),
      'users.personalFile.get': () => ({ content: 'Original', hash: String(revision) }),
      'users.personalFile.set': () => ({ ok: true }),
      'logs.tail': () => ({
        file: 'studio.log',
        cursor: cursor++,
        lines: Array.from({ length: 10 }, (_, i) => 'Proof ' + i + ' · run ' + cursor),
      }),
      'update.status': () => ({
        effectiveChannel: 'stable',
        schedule: { install: { kind: 'git' } },
        updateAvailable: {
          latestVersion: '1.2',
          currentVersion: '1.1',
          upstreamRef: 'trunk',
          upstreamSha: 'ffe122aa',
        },
      }),
      'update.run': () => ({ ok: true, runId: 'latest' }),
    })
    const page = await openStudio(hq, studio, true)
    const called = (name: string) => studio.calls.filter((c) => c.method === name)
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const view = (section: string) => page.getByLabel('OpenClaw section').selectOption(section)
    await click('Search')
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Devices and nodes')
    await search.press('Enter')
    await page.locator('.claw-item').getByText('Print station').click()
    await expect(page.getByText('Rotate token')).toBeVisible()
    expect(await page.locator('body').textContent()).not.toContain(secret)
    await page.screenshot({ path: info.outputPath('device.png') })
    await click('Rename device')
    await page.getByLabel('Device label').fill('Ink studio')
    await click('Review changes')
    await click('Rename device')
    await expect(page.locator('.claw-item').getByText('Ink studio', { exact: true })).toBeVisible()
    await view('profile')
    // Settings follows the View list: its title changes and Back returns.
    const title = page.locator('.agent-top h2')
    await expect(title).toHaveText('Profile')
    await page.locator('.agent-top').getByRole('button', { name: 'Go back', exact: true }).click()
    await expect(title).toHaveText(/^Devices/)
    await view('profile')
    await click('Edit instructions')
    const instructions = page.getByRole('textbox', { name: 'Instructions' })
    await instructions.fill('Keep this draft')
    await click('Review changes')
    revision++
    await click('Edit instructions')
    await expect(page.getByText(/Your instructions changed/)).toBeVisible()
    await expect(instructions).toHaveValue('Keep this draft')
    expect(called('users.personalFile.set')).toHaveLength(0)
    await click('Cancel')
    await view('secrets')
    await click('Import environment file')
    await page.getByLabel('Paste .env text').fill('PAPER=cream\nINK_KEY=' + secret)
    await click('Review changes')
    await expect(page.getByText('Provided privately')).toBeVisible()
    expect(await page.locator('body').textContent()).not.toContain(secret)
    expect(called('secrets.store.set')).toHaveLength(0)
    await click('Import environment file')
    await expect(page.getByText('2 entries saved.')).toBeVisible()
    await view('configuration')
    await expect(page.getByText('Raw configuration')).toBeVisible()
    expect(await page.locator('body').textContent()).not.toContain(secret)
    await expect(page.getByText('Save and apply')).toHaveCount(0)
    await view('labs')
    await click('Disable Code mode')
    await click('Disable Code mode')
    await expect.poll(() => called('config.patch').length).toBe(1)
    await view('updates')
    await click('Run update')
    await expect(page.getByText(/Update the gateway to/)).toBeVisible()
    await click('Cancel')
    expect(called('update.run')).toHaveLength(0)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('updates.png') })
    await view('diagnostics')
    await page.getByText('Follow gateway logs', { exact: true }).click()
    const filter = page.locator('.claw-panel input[type=search]')
    await filter.fill('Proof 8')
    await filter.blur()
    await expect(page.getByText('Proof 8 · run 3')).toBeVisible({ timeout: 12000 })
    await expect(filter).toHaveValue('Proof 8')
    await expect(page.getByText('Proof 5 · run 3')).toHaveCount(0)
    await click('Pause updates')
    expect(called('logs.tail')[1].params.cursor).toBe(1)
  } finally {
    studio.close()
  }
})
