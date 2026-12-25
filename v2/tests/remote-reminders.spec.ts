import { test, expect, Fixture, jasper } from './support/fixture'
import { base, installStudio } from './support/studio'
import { taskAction } from './support/tasks'

test.skip(process.platform !== 'darwin', 'Apple Reminders are read on a Mac.')
test.use({ withMacServices: true })

test('Apple Reminders import into a signed-in remote gateway once, after review', async ({
  hq: { page, app },
}, info) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate((_, origin) => {
      const state = Object.assign(globalThis, { studioAttempts: 1, posted: [] as Record<string, unknown>[] })
      const previous = globalThis.fetch
      const base = '/api/plugins/hermes-hq-push/tasks'
      const tasks: Record<string, unknown>[] = [
        { id: 'one', title: 'Review the exhibit labels', status: 'open', rev: 1, who: 'me' },
      ]
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || !url.pathname.startsWith(base)) return previous(input, init)
        const path = url.pathname.slice(base.length)
        if (path === '/settings') return Response.json({ enabled: true })
        if (!path && init?.method === 'GET')
          return Response.json({
            rev: tasks.length,
            tasks,
            fields: true,
            repeats: ['daily', 'weekly'],
            settings: { enabled: true },
          })
        if (!path && init?.method === 'POST') {
          const body = JSON.parse(String(init.body))
          state.posted.push(body)
          const task = { ...body, id: 'r' + tasks.length, rev: 1, status: 'open' }
          tasks.push(task)
          return Response.json(task)
        }
        throw Error('Unexpected Tasks request')
      }
    }, base)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    remote.setDefaultTimeout(10000)
    await jasper(remote)
    const rail = remote.getByRole('navigation', { name: 'Workspace' })
    await rail.getByRole('button', { name: 'More', exact: true }).click()
    await remote
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Tasks', exact: true })
      .click()
    const panel = remote.getByRole('main', { name: 'Tasks', exact: true })
    await expect(panel.getByRole('button', { name: 'Task actions' })).toBeVisible()
    await taskAction(remote, 'Import from Reminders…')
    await panel.getByRole('button', { name: 'Review open reminders' }).click()
    await expect(panel.getByRole('checkbox', { name: /Ask about linen/ })).toBeChecked()
    await panel.getByRole('checkbox', { name: /Confirm printer/ }).uncheck()
    await remote.screenshot({ path: info.outputPath('review.png'), scale: 'css' })
    await panel.getByRole('button', { name: 'Import selected' }).click()
    await expect(panel.getByText('Imported 1 reminder.')).toBeVisible()
    expect(await app.evaluate(() => (globalThis as unknown as { posted: unknown[] }).posted)).toEqual([
      {
        title: 'Ask about linen',
        notes: 'Choose A4.',
        due: '2028-05-09',
        repeat: 'weekly',
        who: 'me',
        prep: false,
        source: { kind: 'reminders', reminder_id: 'paper-1' },
      },
    ])
    await panel.getByRole('button', { name: 'Review open reminders' }).click()
    await expect(panel.getByText('1 selected · 1 already imported')).toBeVisible()
    await expect(panel.getByRole('checkbox', { name: /Ask about linen/ })).toHaveCount(0)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
