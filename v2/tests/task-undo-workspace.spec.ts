import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.skip(process.platform === 'linux', 'Remote Tasks is a Mac and Windows workspace destination.')

const day = (offset: number) => {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + offset)
  const pad = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

/** A signed-in gateway with a small shared task list, kept in the main process. */
async function studioTasks(app: ElectronApplication, page: Page, studio: Fixture, first: unknown[]) {
  await installStudio(app, studio)
  await app.evaluate(
    (_, { origin, first }) => {
      const previous = globalThis.fetch
      const root = '/api/plugins/hermes-hq-push/tasks'
      const state = Object.assign(globalThis, {
        studioAttempts: 1,
        studioTasks: first as Record<string, unknown>[],
        studioRev: 1,
      })
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || !url.pathname.startsWith(root)) return previous(input, init)
        const path = url.pathname.slice(root.length)
        if (path === '/settings') return Response.json({ enabled: true })
        if (!path && init?.method === 'GET')
          return Response.json({
            rev: state.studioRev,
            tasks: state.studioTasks,
            fields: true,
            settings: { enabled: true },
          })
        const body = init?.body ? JSON.parse(String(init.body)) : {}
        state.studioRev++
        if (!path && init?.method === 'POST') {
          const task = { ...body, id: 'made-' + state.studioRev, rev: 1, status: 'open' }
          state.studioTasks.push(task)
          return Response.json(task)
        }
        const task = state.studioTasks.find((t) => '/' + t.id === path)
        if (!task) return new Response(null, { status: 404 })
        if (init?.method === 'DELETE') {
          state.studioTasks.splice(state.studioTasks.indexOf(task), 1)
          return Response.json({ ok: true })
        }
        return Response.json(Object.assign(task, body, { rev: (task.rev as number) + 1 }))
      }
    },
    { origin: base, first },
  )
  await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
  await expect.poll(() => app.windows().length).toBe(2)
  const remote = app.windows().find((w) => w !== page)!
  await jasper(remote)
  await remote
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await remote
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Tasks', exact: true })
    .click()
  const panel = remote.getByRole('main', { name: 'Tasks', exact: true })
  const saved = () =>
    app.evaluate(() => (globalThis as unknown as { studioTasks: Record<string, unknown>[] }).studioTasks)
  return { remote, panel, saved }
}

test('Undo takes back a task just added, and only that one', async ({ hq: { page, app } }) => {
  const studio = new Fixture()
  try {
    const { remote, panel, saved } = await studioTasks(app, page, studio, [
      { id: 'one', title: 'Water the ferns', status: 'open', rev: 1, who: 'me', due: day(0) },
    ])
    await panel.getByLabel('Task title', { exact: true }).fill('Sweep the shed')
    await panel.getByLabel('Task title', { exact: true }).press('Enter')
    const note = remote.locator('.task-undo')
    await expect(note).toContainText('Added “Sweep the shed”')
    expect(await saved()).toHaveLength(2)
    await note.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(saved).toHaveLength(1)
    expect((await saved())[0].title).toBe('Water the ferns')
    await expect(note).toHaveCount(0)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a task dropped on another day moves there, keeps its time and can go back', async ({
  hq: { page, app },
}) => {
  const studio = new Fixture()
  try {
    const { remote, panel, saved } = await studioTasks(app, page, studio, [
      { id: 'one', title: 'Print the labels', status: 'open', rev: 1, who: 'me', due: day(1) + 'T14:30:00Z' },
      { id: 'two', title: 'Pick up frames', status: 'open', rev: 1, who: 'me', due: day(3) },
    ])
    await panel
      .getByRole('button', { name: /^Upcoming/ })
      .first()
      .click()
    const row = panel.locator('.task-row', { hasText: 'Print the labels' })
    await expect(row).toHaveAttribute('draggable', 'true')
    const due = async () => String((await saved()).find((t) => t.id === 'one')!.due)
    const first = await due()
    await row.dragTo(panel.locator('.task-group', { hasText: 'Pick up frames' }))
    await expect.poll(due).not.toBe(first)
    expect((await due()).slice(0, 10)).toBe(day(3))
    const note = remote.locator('.task-undo')
    await expect(note).toContainText('Scheduled for')
    await note.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(async () => new Date(await due()).getTime()).toBe(new Date(first).getTime())

    const target = panel.locator('.task-week [role="group"] button[aria-pressed="false"]').last()
    const key = (await target.getAttribute('aria-label'))!.split(' ')[1].replace(',', '')
    await row.dragTo(target)
    if (key !== day(1)) await expect.poll(async () => (await due()).slice(0, 10)).toBe(key)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
