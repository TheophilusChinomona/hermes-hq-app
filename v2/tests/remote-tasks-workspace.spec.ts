import { test, expect, Fixture, jasper } from './support/fixture'
import { base, installStudio } from './support/studio'
import { taskAction } from './support/tasks'

test.skip(process.platform === 'linux', 'Remote Tasks is a Mac and Windows workspace destination.')
test.use({ visualReferences: true })

test('pin, open, create, edit and complete Tasks on the signed-in remote; losing Tasks hides the pin', async ({ hq: { page, app } }, info) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate((_, origin) => {
      const state = Object.assign(globalThis, { studioAttempts: 1, tasksEnabled: true })
      const previous = globalThis.fetch
      const base = '/api/plugins/hermes-hq-push/tasks'
      let rev = 1
      const tasks = [{ id: 'one', title: 'Review the exhibit labels', status: 'needs_you', rev: 1,
        who: 'together', bot: 'jasper', status_note: 'Which caption should go first?', priority: 2 }]
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || !url.pathname.startsWith(base)) return previous(input, init)
        if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access') throw Error('Wrong authority')
        if (!state.tasksEnabled) return new Response(null, { status: 404 })
        const path = url.pathname.slice(base.length)
        if (path === '/settings') return Response.json({ enabled: true })
        if (!path && init?.method === 'GET') return Response.json({ rev, tasks, fields: true, pages: true, settings: { enabled: true } })
        if (path === '/two/page' && init?.method === 'GET') return new Response(
          '<p class="summary">Proof ready</p><section><h2>Printing</h2><div class="card prose"><p>Check the margins</p>' +
          '<script>document.title="unsafe"</script><img src="https://example.invalid/never" /></div></section>',
          { headers: { 'content-type': 'text/html; charset=utf-8' } })
        const body = JSON.parse(String(init?.body))
        if (!path && init?.method === 'POST') {
          const task = { ...body, id: 'two', rev: 1, status: 'open' }
          tasks.push(task)
          rev++
          return Response.json(task)
        }
        if (path === '/one' && init?.method === 'PATCH' && body.rev === tasks[0].rev &&
            body.chat?.profile === 'jasper' && body.chat.session_id.startsWith('jasper-')) {
          rev++
          return Response.json(Object.assign(tasks[0], body, { rev: body.rev + 1 }))
        }
        if (path === '/two' && init?.method === 'PATCH' && body.rev === tasks[1]?.rev) {
          rev++
          return Response.json(Object.assign(tasks[1], body, { rev: body.rev + 1 }))
        }
        throw Error('Unexpected Tasks request')
      }
    }, base)
    await page.evaluate(address => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find(w => w !== page)!
    await jasper(remote)
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await expect(remote.locator('html')).toHaveAttribute('data-theme', 'dark')
    await remote.locator('#composer').fill('Keep the exhibit notes')
    const rail = remote.getByRole('navigation', { name: 'Workspace' })
    const place = (name: string) => rail.getByRole('button', { name, exact: true })
    const shot = async (name: string) => {
      await remote.mouse.move(4, 4)
      await remote.screenshot({ path: info.outputPath(name + '.png'), scale: 'css' })
    }
    await place('More').press('Enter')
    const more = remote.getByRole('group', { name: 'More destinations' })
    await expect(more.getByRole('button', { name: 'Pin Tasks', exact: true })).toBeVisible()
    await shot('available')
    await remote.locator('#workspace-more').getByRole('button', { name: 'Edit pins' }).click()
    const edit = remote.getByRole('dialog', { name: 'Edit pins' })
    await expect(edit.getByLabel('Add destination').locator('option[value="tasks"]')).toHaveText('Tasks')
    await edit.getByRole('button', { name: 'Cancel' }).click()
    await place('More').click()
    await more.getByRole('button', { name: 'Pin Tasks', exact: true }).click()
    await more.getByRole('button', { name: 'Tasks', exact: true }).click()
    const panel = remote.getByRole('main', { name: 'Tasks', exact: true })
    const title = panel.getByLabel('Task title', { exact: true })
    await expect(panel.getByText('Review the exhibit labels')).toBeVisible()
    await title.fill('Check the catalogue')
    await panel.getByRole('button', { name: 'Task options' }).click()
    const assigned = panel.getByRole('combobox', { name: 'Assigned to', exact: true })
    await assigned.selectOption('together')
    await expect(panel.getByRole('button', { name: 'Add and open chat' })).toBeEnabled({ timeout: 3000 })
    await assigned.selectOption('me')
    await panel.getByRole('button', { name: 'Add task', exact: true }).click()
    await panel.getByRole('button', { name: /^Open Check the catalogue/ }).press('Enter')
    await expect(title).toBeFocused()
    await panel.getByText('Task page and deliverables', { exact: true }).click()
    await expect(panel.getByText('Check the margins')).toBeVisible()
    await expect(panel.locator('img[src*="never"]')).toHaveCount(0)
    expect(await remote.title()).not.toBe('unsafe')
    await title.fill('Publish the catalogue')
    await shot('detail')
    await panel.getByRole('button', { name: 'Save task' }).click()
    const complete = panel.getByRole('button', { name: 'Complete Publish the catalogue' })
    await expect(complete).toBeEnabled()
    await expect(place('Tasks')).toHaveAccessibleName('Tasks')
    const target = await place('Tasks').boundingBox()
    expect(Math.min(target!.width, target!.height)).toBeGreaterThanOrEqual(24)
    await shot('tasks')
    await complete.click()
    await expect(complete).toHaveCount(0)
    await place('Chat').click()
    await expect(remote.locator('#composer')).toHaveValue('Keep the exhibit notes')
    await remote.getByRole('button', { name: 'Search', exact: true }).click()
    const search = remote.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Tasks')
    await remote.getByRole('option', { name: /^Tasks\b/ }).first().click()
    await expect(panel.getByText('Review the exhibit labels')).toBeVisible()
    await place('Chat').click()
    await remote.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      saved.interfaceStyle = { ...saved.interfaceStyle, scale: 'largest' }
      localStorage.setItem('hq.settings', JSON.stringify(saved))
    })
    await remote.reload()
    await expect(remote.locator('html')).toHaveAttribute('data-ui-scale', 'largest')
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce', contrast: 'more' })
    await remote.bringToFront()
    const remoteWindow = await app.browserWindow(remote)
    await remoteWindow.evaluate(win => win.setContentSize(520, 500))
    await expect.poll(() => remote.evaluate(() => innerWidth)).toBe(520)
    await place('Tasks').click()
    await expect(panel.getByText('Review the exhibit labels')).toBeVisible()
    await expect(panel.locator('.work-header').getByRole('button', { name: 'Task views, Today' })).toBeVisible()
    expect(await panel.locator('.work-header').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    const bounds = await panel.locator('.work-header').evaluate(header =>
      ['.task-header-view > :first-child', '.task-progress', '.task-waiting', '.tasks-toolbar'].map(selector => {
        const { left, right, top, height } = header.querySelector(selector)!.getBoundingClientRect()
        return { left, right, center: top + height / 2 }
      }))
    for (const [i, item] of bounds.entries()) {
      expect(Math.abs(item.center - bounds[0].center)).toBeLessThan(2)
      if (i) expect(item.left).toBeGreaterThanOrEqual(bounds[i - 1].right)
    }
    await shot('compact')
    await panel.getByRole('button', { name: 'Reply to Jasper about Review the exhibit labels' }).click()
    await expect(remote.locator('#composer')).toHaveValue(/About “Review the exhibit labels” \(task one\)/, { timeout: 8000 })
    const chat = [...studio.hiddenGroupSessions].find(id => id.startsWith('jasper-'))
    expect(chat).toBeTruthy()
    expect(studio.threads.get(chat!)).toEqual([])
    await place('Tasks').click()
    await expect(panel.getByText('Review the exhibit labels')).toBeVisible()
    await app.evaluate(() => Object.assign(globalThis, { tasksEnabled: false }) && true)
    await taskAction(remote, 'Refresh tasks')
    await expect(place('Tasks')).toHaveCount(0)
    await expect(panel.getByRole('status')).toContainText('Tasks isn’t available')
    await expect(panel.getByText('Review the exhibit labels')).toHaveCount(0)
    await shot('unavailable')
    await place('More').click()
    await expect(more.getByRole('button', { name: 'Tasks', exact: true })).toHaveCount(0)
    await shot('hidden-pin')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a due task on a remote gateway alerts this Mac once, with receipts kept for that gateway', async ({ hq: { page, app } }) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(({ Notification }, origin) => {
      const state = Object.assign(globalThis, { studioAttempts: 1, remoteAlerts: [] as string[] })
      Notification.isSupported = () => true
      Notification.prototype.show = function () {
        state.remoteAlerts.push(this.title)
      }
      const previous = globalThis.fetch
      const tasks = [
        { id: 'due', title: 'Collect the proof', status: 'open', rev: 1, who: 'me', due: new Date(Date.now() - 5000).toISOString() },
        { id: 'bots', title: 'For the Bot', status: 'open', rev: 1, who: 'bot', bot: 'jasper', due: new Date(Date.now() - 5000).toISOString() },
      ]
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || !url.pathname.startsWith('/api/plugins/hermes-hq-push/tasks')) return previous(input, init)
        return Response.json(url.pathname.endsWith('/settings') ? { enabled: true } : { rev: 1, tasks, fields: true, settings: { enabled: true } })
      }
    }, base)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const alerts = () => app.evaluate(() => (globalThis as unknown as { remoteAlerts: string[] }).remoteAlerts.filter((t) => t === 'Task reminder').length)
    await expect.poll(alerts, { timeout: 15_000 }).toBe(1)
    const stored = () => remote.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('hq.tasks.delivered')))
    await expect.poll(async () => (await stored()).length).toBe(1)
    expect((await stored())[0]).toMatch(/^hq\.tasks\.delivered:./)
    await remote.evaluate(() => window.dispatchEvent(new Event('hq.tasks.changed')))
    await remote.waitForTimeout(500)
    expect(await alerts()).toBe(1)
  } finally {
    studio.gateway.close()
  }
})
