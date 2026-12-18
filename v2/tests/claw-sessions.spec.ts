import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

test('Right-click session workspace edits the target file, reviews a diff and keeps drafts and schedules separate', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  const sid = 'agent:main:studio'
  try {
    const list = studio.methods['sessions.list']
    const file = { path: '/Studio/Cover.md', hash: 'cover-a', content: '# Blue cover', previewKind: 'text' }
    Object.assign(studio.methods, {
      'sessions.list': (p: Record<string, unknown>) => ({
        sessions: [
          ...(list(p) as { sessions: unknown[] }).sessions,
          { agentId: 'main', key: 'agent:main:cron:morning', label: 'Print queue check', createdVia: 'cron' },
        ],
      }),
      'sessions.files.list': () => ({
        browser: { entries: [{ path: file.path, name: 'Cover.md', workspacePath: 'Cover.md' }] },
      }),
      'sessions.files.get': () => ({ file }),
      'sessions.files.set': ({ content }: { content: string }) => {
        file.content = content
        file.hash = 'cover-b'
        return { file }
      },
      'sessions.diff': () => ({
        branch: 'studio',
        baseRef: 'main',
        files: [{ path: file.path, additions: 1, deletions: 1, patch: '-Blue cover\n+Green cover' }],
      }),
      'sessions.groups.list': () => ({ groups: [{ name: 'Illustration' }] }),
    })
    const page = await openStudio(hq, studio, true)
    const { click, item, button } = toolbox(page)
    const panel = page.locator('.claw-panel')
    const composer = page.locator('#composer')
    await composer.fill('Keep this on the original Bot')
    await click('Sessions')
    const drawer = page.getByRole('main', { name: 'Sessions' })
    await expect(drawer).not.toContainText('Print queue check')
    await drawer.getByText('Studio notes', { exact: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Session workspace…' }).click()
    await expect(panel).toContainText(sid)
    await item('Session files').click()
    await item('Cover.md').click()
    await click('Edit session file')
    await page.getByLabel('File contents').fill('# Green cover')
    await click('Review changes')
    await click('Edit session file')
    await expect(panel.locator('.claw-markdown')).toContainText('Green cover')
    expect(studio.calls.find((c) => c.method === 'sessions.files.set')?.params).toEqual({
      sessionKey: sid,
      path: file.path,
      expectedHash: 'cover-a',
      content: '# Green cover',
    })
    await click('Session files')
    await click('Session workspace')
    await item('Git changes').click()
    await item(file.path).click()
    await expect(panel.locator('[data-change="+"]')).toContainText('Green cover')
    await page.screenshot({ path: info.outputPath('diff.png') })
    await click('Session diff')
    await click('Session workspace')
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await click('Session workspace')
    await expect(panel).toContainText('Studio notes')
    await expect(panel).not.toContainText('Print queue check')
    await click('Display and filters')
    await page.getByRole('switch', { name: 'Include scheduled and background runs' }).click()
    await click('Display and filters')
    await expect(panel).toContainText('Print queue check')
    await page.screenshot({ path: info.outputPath('sessions.png') })
    await item('Studio notes').click()
    await click('Snooze session')
    await expect(page.getByLabel('Wake', { exact: true })).toBeVisible()
    await click('Review changes')
    await click('Snooze session')
    await expect(panel).toContainText('Session updated.')
    expect(studio.calls.find((c) => c.method === 'sessions.patch')?.params).toMatchObject({
      key: sid,
      expectedSessionId: 'two',
      snoozedUntil: expect.any(Number),
    })
    // The saved notice renders before the editor releases its navigation lock.
    await expect(page.getByLabel('OpenClaw section')).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    if (await drawer.isVisible()) await page.keyboard.press('Escape')
    await expect(composer).toHaveValue('Keep this on the original Bot')
    await expect(button('Search')).toBeAttached()
  } finally {
    studio.close()
  }
})
