import { readFile } from 'node:fs/promises'
import { test, expect } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'
import { studioSave, toolbox } from './support/open-claw-ui'
test('Activity counts visible conversations, inspects runs and isolates an artifact download', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  const headers: string[] = []
  const studio = await gateway(false, false, (req, res) => {
    headers.push([req.headers.authorization, req.headers.cookie].filter(Boolean).join(','))
    res.end('Hello studio')
  })
  try {
    const listing = studio.methods['sessions.list']
    Object.assign(studio.methods, {
      'sessions.list': (q: Record<string, unknown>) =>
        q.includeActivitySummary
          ? {
              sessions: [
                {
                  key: sid,
                  label: 'Trial run',
                  lastActivityAt: Date.now() - 16000,
                  observerDigest: { runId: 'studio-run' },
                },
                { key: 'agent:main:cron:test', label: 'Daily proof', lastActivityAt: Date.now() - 20000 },
              ],
              activityPulse: { sessions: 2 },
            }
          : listing(q),
      'audit.run.inspect': () => ({
        run: { status: 'succeeded' },
        decisionDisplays: [{ title: 'Paper stock', summary: 'The decision was approved' }],
      }),
      'artifacts.list': () => ({ artifacts: [{ artifactId: 'sheet', filename: 'proof.txt', type: 'file' }] }),
      'artifacts.download': () => ({ url: '/sheet.txt?ticket=private-link' }),
    })
    const saved = info.outputPath('proof.txt')
    const page = await openStudio(hq, studio, true)
    await studioSave(hq.app, page, saved)
    const { item, click, open, apply } = toolbox(page)
    await open('OpenClaw Activity')
    const slider = page.getByRole('slider', { name: 'Sessions by time' })
    await expect(slider).toHaveAttribute('aria-valuetext', /1 session$/)
    await slider.press('ArrowLeft')
    const bars = page.locator('.claw-bars i')
    await expect(bars.last()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await bars.last().evaluate((e) => e.clientHeight)).toBeGreaterThan(40)
    await expect(page.getByText('1 session · From the visible list')).toBeVisible()
    await expect(slider).toHaveAttribute('aria-valuetext', /0 sessions$/)
    await expect(item('Daily proof')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('activity.png') })
    await item('Filter sessions').click()
    await page.getByRole('switch', { name: 'Include scheduled and background runs' }).click()
    await click('Filter sessions')
    await expect(item('Daily proof')).toBeVisible()
    await expect(slider).toHaveAttribute('aria-valuetext', /2 sessions$/)
    await click('Inspect run')
    await expect(item('Paper stock')).toBeVisible()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('run.png') })
    await page.getByRole('button', { name: /Session activity/ }).click()
    await page
      .locator('.claw-item')
      .filter({ hasText: 'Trial run' })
      .getByRole('button', { name: 'Artifacts' })
      .click()
    await apply('Save file')
    await expect(page.getByText('File saved.')).toBeVisible()
    expect(await readFile(saved, 'utf8')).toBe('Hello studio')
    expect(headers).toEqual([''])
    await expect(page.locator('body')).not.toContainText('private-link')
    expect(studio.calls.find((c) => c.method === 'artifacts.download')?.params).toEqual({
      artifactId: 'sheet',
      sessionKey: sid,
      agentId: 'main',
    })
  } finally {
    studio.close()
  }
})
