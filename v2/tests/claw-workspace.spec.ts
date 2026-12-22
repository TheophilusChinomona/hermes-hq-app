import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
test('OpenClaw agent editing, live systems, worktree recovery and private portals on the Mac', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(65000)
  const urls: string[] = []
  const studio = await gateway(false, false, (req, res) => {
    urls.push(req.url || '')
    res.setHeader('Content-Type', 'text/html')
    res.end(
      '<!doctype html><title>Page</title><main>Editorial room</main><script>document.body.append(typeof window.hq+" "+typeof process)</script>',
    )
  })
  try {
    const file = { name: 'SOUL.md', hash: '1'.repeat(64), content: '# Studio\n\nPrint **bold** headlines.' }
    let cpu = 20
    const portals = [
      {
        id: 'portal1',
        title: 'Studio proofs',
        port: 3000,
        url: '/room?openclaw_portal=private-value',
        tokenQuery: 'private-value',
      },
    ]
    Object.assign(studio.methods, {
      'agents.files.get': () => ({ file }),
      'agents.files.set': ({ content }: { content: string }) => {
        file.content = content
        return {}
      },
      'system.info': () => ({
        machineName: 'Birch',
        cpuCount: 4,
        cpuPercent: cpu,
        memoryFreeBytes: 4096,
        memoryTotalBytes: 8192,
        disks: [{ mount: '/', usedPercent: 17 }],
      }),
      'environments.list': () => ({
        profiles: [{ id: 'p', label: 'Proof reader' }],
        environments: [
          { id: 'desk', type: 'local' },
          { id: 'press', type: 'worker', status: 'ready' },
        ],
      }),
      'environments.destroy': () => ({}),
      'worktrees.list': () => ({
        worktrees: [{ id: 'wt', name: 'Book cover', branch: 'artwork', path: '/Studio/Cover' }],
      }),
      'worktrees.remove': () => ({ removed: false, snapshotError: 'Disk full' }),
      'portal.list': () => ({ portals }),
      'portal.open': () => ({}),
      'portal.close': () => ({}),
    })
    const page = await openStudio(hq, studio, true)
    const { open, click, item, view, apply } = toolbox(page)
    await open('Manage agent files')
    await item('SOUL.md').click()
    await expect(page.locator('.claw-markdown strong')).toHaveText('bold')
    await click('Edit file')
    await page.getByLabel('File contents').fill('# Editions\n\nNew cover')
    await click('Preview Markdown')
    await expect(page.locator('.claw-markdown h1')).toHaveText('Editions')
    await click('Review changes')
    file.hash = '2'.repeat(64)
    file.content = 'Other edits'
    await click('Edit file')
    await expect(page.locator('.claw-panel')).toContainText('Other edits')
    await page.screenshot({ path: info.outputPath('conflict.png') })
    await click('Overwrite file')
    await click('Review changes')
    await click('Overwrite file')
    await expect(page.locator('.claw-markdown')).toContainText('New cover')
    expect(studio.calls.find((c) => c.method === 'agents.files.set')?.params.expectedHash).toEqual(file.hash)
    await view('systems')
    await expect(item('Birch')).toBeVisible()
    cpu = 66
    studio.event('node.hostStats', {})
    await expect(page.locator('.claw-panel')).toContainText('66%', { timeout: 4000 })
    await page.screenshot({ path: info.outputPath('systems.png') })
    await view('cloudWorkers')
    await item('Ready pool').click()
    await expect(page.locator('.claw-panel')).toContainText('press')
    await expect(page.locator('.claw-panel')).not.toContainText('desk')
    await view('worktrees')
    await expect(page.getByRole('button', { name: 'Delete worktree' })).toHaveCount(0)
    await page.getByRole('button', { name: /^More for / }).first().click()
    await page.getByRole('menuitem', { name: 'Delete worktree' }).click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
    await click('Delete worktree')
    await expect(page.locator('.claw-panel')).toContainText('Disk full')
    await expect(page.getByRole('button', { name: 'Delete without snapshot' })).toBeVisible()
    expect(studio.calls.filter((c) => c.method === 'worktrees.remove').map((c) => c.params)).toEqual([
      { id: 'wt' },
    ])
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await view('portals')
    const content = page.locator('.claw-panel')
    await expect(content).toContainText('Studio proofs')
    await expect(content).not.toContainText('private-value')
    const opened = hq.app.waitForEvent('window')
    await apply('Preview portal')
    const win = await opened
    await expect(win.locator('body')).toContainText('undefined undefined')
    expect(urls).toContain('/room?openclaw_portal=private-value')
    await win.close()
    await expect(content).toContainText('Portal opened.')
    await page.screenshot({ path: info.outputPath('portals.png') })
    portals.pop()
    studio.event('portal.changed', {})
    await expect(content).toContainText('No open portals', { timeout: 4000 })
  } finally {
    studio.close()
  }
})
