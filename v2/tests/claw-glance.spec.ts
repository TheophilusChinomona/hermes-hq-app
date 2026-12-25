import { expect, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'

test.skip(process.platform !== 'darwin')

test('More opens one OpenClaw page with health, what waits, the next jobs and what is left of each plan', async ({
  hq,
}, info) => {
  const studio = await gateway(false)
  try {
    const soon = Date.now() + 3600_000
    Object.assign(studio.methods, {
      'question.list': () => ({
        questions: [{ id: 'q1', questions: [{ questionId: 'a', question: 'Which paper?' }] }],
      }),
      'cron.list': () => ({
        jobs: [
          {
            id: 'a',
            name: 'Morning proofs',
            enabled: true,
            schedule: { kind: 'every', everyMs: 7200000 },
            state: { nextRunAtMs: soon },
          },
        ],
      }),
      'usage.status': () => ({
        providers: [
          {
            provider: 'sample',
            displayName: 'Sample AI',
            windows: [{ label: 'Weekly', usedPercent: 30, resetAt: soon }],
          },
        ],
      }),
    })
    const page = await openStudio(hq, studio, true)
    const win = await hq.app.browserWindow(page)
    await win.evaluate((w) => w.setSize(1100, 860))
    await win.dispose()
    await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
    await page.locator('#workspace-more').getByRole('button', { name: 'Gateway Status', exact: true }).click()
    const panel = page.locator('.claw-panel')
    for (const text of ['Healthy', 'Which paper?', 'Morning proofs', 'Sample AI', 'Weekly', '70% left'])
      await expect(panel).toContainText(text)
    // The plan limits show once, as the provider's own usage windows.
    await expect(panel.getByRole('progressbar')).toHaveCount(1)
    await expect(panel.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '70% left')
    await page.screenshot({ path: info.outputPath('glance.png'), scale: 'css' })
    await panel.getByRole('button', { name: /Which paper/ }).click()
    await expect(page.getByLabel('OpenClaw section')).toHaveValue('questions')
  } finally {
    studio.close()
  }
})
