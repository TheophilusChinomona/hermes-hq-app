import { test, expect } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { createServer } from 'node:http'
import { once } from 'node:events'
test('OpenClaw Workshop, library, channel approvals and isolated plugin and MCP pages', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(75000)
  let unexpected = 0
  const other = createServer((_, res) => {
    unexpected++
    res.end('Outside')
  }).listen(0, '127.0.0.1')
  await once(other, 'listening')
  const bound = other.address()
  if (!bound || typeof bound === 'string') throw Error()
  const forbidden = 'http://127.0.0.1:' + bound.port + '/blocked'
  const requests: string[] = []
  const studio = await gateway(false, false, (req, res) => {
    if (req.headers.authorization || req.headers.cookie) unexpected++
    requests.push(req.url || '')
    if (req.url === '/api/channels/nostr/prints/profile/import') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ merged: { name: 'Alex Print' } }))
      return
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(
      '<h1>Studio tools</h1><a href="' +
        forbidden +
        '">Other</a><script>fetch("' +
        forbidden +
        '").catch(()=>{})</script>',
    )
  })
  try {
    const privateValue = 'sensitive-ink-value'
    const entry = { skillId: 'sample', revision: 'v1', slug: 'paper', canEdit: true }
    const calls = (method: string) => studio.calls.filter((c) => c.method === method)
    const pending = [
      {
        channel: 'telegram',
        accountId: 'desk',
        requestId: 'req1',
        senderId: 'studio-guest',
        notifySupported: true,
      },
    ]
    Object.assign(studio.methods, {
      'skills.proposals.list': () => ({
        proposals: [{ id: 'one', title: 'Update ink', skillName: 'Ink', status: 'pending' }],
      }),
      'skills.proposals.inspect': () => ({
        revisionHash: 'abc',
        record: { scan: { state: 'passed' } },
        content: 'Use blue ink',
      }),
      'skills.workshop.read': () => ({ content: 'Use green ink' }),
      'skills.proposals.apply': () => ({ ok: true }),
      'skills.library.list': () => ({ entries: [entry] }),
      'skills.library.read': () => ({
        entry,
        content: 'Paper sizes',
        files: [{ path: 'docs/guide.md', content: 'Our guide' }],
      }),
      'skills.library.save': () => ({ ok: true }),
      'channels.pairing.list': () => ({ requests: pending, commandOwnerConfigured: false }),
      'channels.pairing.approve': () => {
        pending.pop()
        return { notification: 'failed' }
      },
      'channels.status': () => ({
        channels: { nostr: { configured: true } },
        channelDefaultAccountId: { nostr: 'prints' },
      }),
      'plugins.list': () => ({ plugins: [{ id: 'color', name: 'Inks', installed: true }] }),
      'plugins.uiDescriptors': () => ({
        controlUiTabs: [
          { label: 'Studio tools', path: '/plugin', pluginId: 'ink' },
          { label: 'Private', path: forbidden },
        ],
      }),
      'config.get': () => ({
        sourceConfig: { mcp: { servers: { studio: { command: 'paper', args: [privateValue] } } } },
        hash: 'rev',
      }),
      'config.patch': () => ({ ok: true }),
      'mcp.app.discover': () => ({
        servers: [
          {
            serverName: 'studio',
            entrypoints: [{ toolName: 'render', title: 'Swatch', entrypoint: { type: 'global' } }],
          },
        ],
      }),
      'mcp.app.launch': () => ({ viewId: 'swatch' }),
      'mcp.app.view': () => ({
        html:
          '<h1>Color preview</h1><button onclick="this.textContent=123">Render</button><img src="' +
          forbidden +
          '">',
      }),
    })
    const page = await openStudio(hq, studio, true)
    const { click, item, open, view, apply } = toolbox(page)
    await open('Skill Workshop')
    await item('Update ink').click()
    await expect(page.getByText(/- Use green ink/)).toBeVisible()
    await page.screenshot({ path: info.outputPath('workshop.png') })
    await apply('Apply proposal')
    await expect
      .poll(() => calls('skills.proposals.apply')[0]?.params)
      .toEqual({ agentId: 'main', proposalId: 'one', expectedRevisionHash: 'abc' })
    await view('skillLibrary')
    await item('paper').click()
    await click('Edit skill')
    await page.getByLabel('SKILL.md').fill('Cut two sheets')
    await click('Review changes')
    await click('Edit skill')
    await expect.poll(() => calls('skills.library.save')[0]?.params.retainFiles).toEqual(['docs/guide.md'])
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await view('channelManager')
    await click('Approve sender')
    await page.getByRole('switch', { name: 'Notify the sender' }).click()
    await click('Review changes')
    await expect(page.getByText('Review · Approve sender')).toBeVisible()
    await page.screenshot({ path: info.outputPath('sender.png') })
    await click('Approve sender')
    await expect(page.getByText(/Notification failed/)).toBeVisible()
    await item('nostr').click()
    await apply('Import from relays')
    await expect(page.getByText(/Alex Print/)).toBeVisible()
    expect(requests).toContain('/api/channels/nostr/prints/profile/import')
    await view('pluginManager')
    await expect(page.getByRole('button', { name: 'Open page', exact: true })).toHaveCount(1)
    const newTab = hq.app.waitForEvent('window')
    await apply('Open page')
    const plugin = await newTab
    await expect(plugin.getByRole('heading', { name: 'Studio tools' })).toBeVisible()
    expect(await plugin.evaluate(() => [typeof window.hq, typeof process])).toEqual([
      'undefined',
      'undefined',
    ])
    // The blocked navigation never commits. Wait for a renderer turn and check the
    // destination and server hit count instead of waiting for a page load.
    await plugin.getByRole('link', { name: 'Other' }).click({ noWaitAfter: true })
    await plugin.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    expect(new URL(plugin.url()).pathname).toBe('/plugin')
    expect(await plugin.evaluate(() => document.querySelector('h1')?.innerText)).toBe('Studio tools')
    await plugin.close()
    await view('mcp')
    await expect(item('studio')).toBeVisible()
    expect(await page.locator('body').textContent()).not.toContain(privateValue)
    await item('Browse apps').click()
    await click('Find apps')
    await apply('Launch app')
    expect(calls('mcp.app.launch')[0].params.sessionKey).toBe(sid)
    const newApp = hq.app.waitForEvent('window')
    await apply('Open app window')
    const inline = await newApp
    await expect(inline.getByRole('heading', { name: 'Color preview' })).toBeVisible()
    expect(await inline.evaluate(() => typeof window.hq)).toBe('undefined')
    await inline.getByRole('button', { name: 'Render' }).click()
    await expect(inline.getByText('123')).toBeVisible()
    expect(unexpected).toBe(0)
    await inline.close()
  } finally {
    studio.close()
    other.close()
    other.closeAllConnections()
  }
})
