import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
test('Agent and job controls target the right-clicked Bot. Gateway changes preserve the active draft.', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(65000)
  const studio = await gateway(false)
  try {
    const agents = [
      { id: 'main', name: 'Nova' },
      { id: 'maple', name: 'Maple' },
    ]
    const job = {
      id: 'paper',
      name: 'Paper selection',
      agentId: 'maple',
      enabled: true,
      sessionTarget: 'isolated',
      configRevision: 'rev-1',
      schedule: { kind: 'every', everyMs: 3600000 },
      payload: { kind: 'agentTurn', message: 'Check paper quality' },
      wakeMode: 'now',
      delivery: { mode: 'none' },
    }
    Object.assign(studio.methods, {
      'agents.list': () => ({ defaultId: 'main', mainKey: 'main', agents }),
      'agents.create': ({ name }: { name: string }) => {
        agents.push({ id: name, name })
        return { agentId: name }
      },
      'agents.update': () => ({ ok: true }),
      'cron.list': () => ({ jobs: [job, { id: 'other', name: 'Other schedule', agentId: 'main' }] }),
      'cron.get': () => ({ job }),
      'cron.runs': () => ({ entries: [{ jobId: 'paper', status: 'ok', summary: 'Selected paper' }] }),
      'cron.run': () => ({ ran: true }),
      'cron.update': ({ patch }: { patch: object }) => {
        Object.assign(job, patch)
        return { job }
      },
      'cron.remove': () => ({ removed: true }),
    })
    const page = await openStudio(hq, studio, true)
    const resize = async (width: number, height: number) => {
      const w = await hq.app.browserWindow(page)
      try {
        await w.evaluate((win, [width, height]) => win.setSize(width, height), [width, height])
      } finally {
        await w.dispose()
      }
      // A menu closes when the window changes size, so let the change arrive first.
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    }
    await resize(1100, 800)
    const { button, click, apply, item, open } = toolbox(page)
    const draft = page.locator('#composer')
    await draft.fill('Proof still being edited')
    const maple = page.locator('.bot-button[data-profile="maple"]')
    await maple.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Scheduled jobs', exact: true }).click()
    const panel = page.locator('.claw-panel')
    await expect(panel).toContainText('Maple')
    await expect(panel).not.toContainText('Other schedule')
    await item('Paper selection').click()
    await click('Run history')
    await expect(panel).toContainText('Selected paper')
    await click('Scheduled job')
    await apply('Pause job')
    await expect(button('Resume job')).toBeVisible()
    expect(job.enabled).toBe(false)
    await resize(520, 500)
    await click('Edit schedule')
    await page.getByLabel('Schedule', { exact: true }).fill('every 2h')
    await click('Review changes')
    expect(job.schedule.everyMs).toBe(3600000)
    await click('Edit schedule')
    await expect(item('Paper selection · Paused')).toBeVisible()
    await expect(panel).toContainText('every 2h')
    await page.screenshot({ path: info.outputPath('scheduled.png') })
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Proof still being edited')
    await resize(1100, 800)
    await maple.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Agent settings and files' }).click()
    await expect(panel).toContainText('@maple')
    await page.keyboard.press('Escape')
    await open('Manage agents')
    await click('Create agent')
    await page.getByLabel('Agent name').fill('cedar')
    await click('Review changes')
    expect(agents).toHaveLength(2)
    await click('Create agent')
    await expect(item('cedar')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.chat-title')).toContainText('Nova')
    await expect(draft).toHaveValue('Proof still being edited')
    expect(
      studio.calls.filter((c) => ['cron.run', 'chat.send', 'cron.remove'].includes(c.method)),
    ).toHaveLength(0)
  } finally {
    studio.close()
  }
})
