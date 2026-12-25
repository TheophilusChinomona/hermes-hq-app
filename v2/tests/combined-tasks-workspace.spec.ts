import { here } from './support/platform'
import { test, expect, Fixture, jasper } from './support/fixture'
import { base, installStudio } from './support/studio'

test.skip(process.platform === 'linux', 'Combined Tasks is a Mac and Windows stage.')
test.use({ withTasks: 'sample', visualReferences: true })

test('Combined Tasks isolates owners, reads a closed gateway, routes detail and removes offline rows', async ({ hq: { page, app } }, info) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate((_, origin) => {
      const state = Object.assign(globalThis, { studioAttempts: 1, combinedOffline: false, combinedEnabled: true, combinedStatus: 200, combinedReads: 0, combinedWrites: 0 })
      const previous = globalThis.fetch
      const tasks = [{ id: '2', rev: 1, title: 'Review the exhibit labels', status: 'needs_you', who: 'together', bot: 'jasper',
        section: 'design', status_note: 'Which caption should go first?', priority: 2 }]
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        const root = '/api/plugins/hermes-hq-push/tasks'
        if (url.origin !== origin || !url.pathname.startsWith(root)) return previous(input, init)
        if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access') throw Error('Wrong gateway authority')
        if (init?.method !== 'GET') { state.combinedWrites++; throw Error('Combined Tasks must not write') }
        if (state.combinedOffline) throw Error('Fictional gateway offline')
        if (state.combinedStatus !== 200) return new Response(null, { status: state.combinedStatus })
        if (url.pathname === root + '/settings') return Response.json({ enabled: state.combinedEnabled })
        if (url.pathname === root) {
          state.combinedReads++
          return Response.json({ rev: 1, tasks, sections: [{ id: 'design', name: 'Design' }], settings: { enabled: state.combinedEnabled }, pages: true })
        }
        if (url.pathname === root + '/2/page') return new Response('<section><h2>Exhibit proof</h2><div class="card prose"><p>Archive task page</p></div></section>',
          { headers: { 'content-type': 'text/html' } })
        throw Error('Unexpected fictional task route')
      }
    }, base)
    await jasper(page)
    await page.locator('#composer').fill('Keep the local review draft')
    await page.evaluate(address => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    let remote = app.windows().find(window => window !== page)!
    await jasper(remote)
    await expect.poll(() => remote.evaluate(() => window.hq.call('host', undefined).then(host => host.remoteTasks))).toBe(true)
    await remote.close()
    await expect.poll(() => app.windows().length).toBe(1)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    const rail = page.getByRole('navigation', { name: 'Workspace' })
    await rail.getByRole('button', { name: 'More', exact: true }).click()
    const more = page.getByRole('group', { name: 'More destinations' })
    await more.getByRole('button', { name: 'Pin Tasks', exact: true }).click()
    await more.getByRole('button', { name: 'Tasks', exact: true }).click()
    const panel = page.getByRole('main', { name: 'Tasks', exact: true })
    const shot = async (name: string) => {
      await page.mouse.move(4, 4)
      const path = info.outputPath(name + '.png')
      await page.screenshot({ path, scale: 'css' })
    }
    await expect(panel.getByText('Choose the finish for the prototype', { exact: true })).toBeVisible()
    await shot('before')
    const picker = panel.getByRole('button', { name: here('Task sources, This Mac') })
    await picker.press('Enter')
    await page.getByRole('menu').press('Escape')
    await expect(picker).toBeFocused()
    await picker.press('Enter')
    await shot('sources')
    await page.getByRole('menuitemradio', { name: 'Combined Tasks', exact: true }).press('Enter')
    const local = panel.getByRole('region', { name: here('Tasks on This Mac') })
    const archive = panel.getByRole('region', { name: 'Tasks on Archive' })
    await expect(local.getByText('Choose the finish for the prototype', { exact: true })).toBeVisible()
    await expect(archive.getByText('Review the exhibit labels', { exact: true })).toBeVisible()
    await expect(panel.getByRole('status').first()).toHaveText('2 of 2 gateways · Read only')
    expect(app.windows().length).toBe(1)
    expect(await panel.getByRole('button', { name: /^Complete / }).count()).toBe(0)
    expect(await panel.getByLabel('Task title', { exact: true }).count()).toBe(0)
    await expect(archive.getByRole('button', { name: /Open Review the exhibit labels.*Archive/ })).toBeVisible()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await shot('combined-light')
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', contrast: 'more' })
    await shot('combined-dark')
    // Identical local task/list IDs never change the selected owner.
    await archive.getByRole('button', { name: /Open Review the exhibit labels/ }).click()
    await expect.poll(() => app.windows().length).toBe(2)
    remote = app.windows().find(window => window !== page)!
    const detail = remote.getByRole('main', { name: 'Tasks', exact: true })
    await expect(detail.getByLabel('Task title', { exact: true })).toHaveValue('Review the exhibit labels')
    await detail.getByText('Task page and deliverables', { exact: true }).click()
    await expect(detail.frameLocator('iframe').getByText('Archive task page')).toBeVisible()
    await remote.screenshot({ path: info.outputPath('owner-detail.png'), scale: 'css' })
    await expect(page.locator('#composer')).toHaveValue('Keep the local review draft')
    // Return to the combined list, with no writes to either gateway.
    await app.evaluate(() => Object.assign(globalThis, { combinedOffline: true }) && true)
    await panel.getByRole('button', { name: 'Refresh combined tasks' }).click()
    await expect(archive.getByText('Review the exhibit labels', { exact: true })).toHaveCount(0)
    await expect(archive.getByRole('status')).toContainText('Offline')
    await expect(archive.getByRole('status')).toHaveCount(1)
    await expect(local.getByText('Choose the finish for the prototype', { exact: true })).toBeVisible()
    await shot('offline')
    const browserWindow = await app.browserWindow(page)
    await browserWindow.evaluate(window => window.setContentSize(520, 500))
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.evaluate(() => { document.documentElement.dataset.uiScale = 'largest' })
    await archive.getByRole('status').scrollIntoViewIfNeeded()
    await shot('compact-offline')
    expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
    await app.evaluate(() => Object.assign(globalThis, { combinedOffline: false }) && true)
    await archive.getByRole('button', { name: 'Retry' }).click()
    await expect(archive.getByText('Review the exhibit labels', { exact: true })).toBeVisible()
    await app.evaluate(() => Object.assign(globalThis, { combinedEnabled: false }) && true)
    await panel.getByRole('button', { name: 'Refresh combined tasks' }).click()
    await expect(archive.getByRole('status')).toContainText('Tasks is off')
    await expect(archive.getByText('Review the exhibit labels', { exact: true })).toHaveCount(0)
    await app.evaluate(() => Object.assign(globalThis, { combinedStatus: 404 }) && true)
    await archive.getByRole('button', { name: 'Retry' }).click()
    await expect(archive.getByRole('status')).toContainText('Install or update the HQ add-on')
    await app.evaluate(() => Object.assign(globalThis, { combinedStatus: 403 }) && true)
    await archive.getByRole('button', { name: 'Retry' }).click()
    await expect(archive.getByRole('status')).toContainText('Sign in again or request access')
    expect(await app.evaluate(() => (globalThis as any).combinedWrites)).toBe(0)
    await rail.getByRole('button', { name: 'Chat', exact: true }).click()
    await expect(page.locator('#composer')).toHaveValue('Keep the local review draft')
    await rail.getByRole('button', { name: 'Tasks', exact: true }).click()
    await expect(panel.getByRole('button', { name: 'Task sources, Combined Tasks' })).toBeVisible()
    await expect(local.getByText('Choose the finish for the prototype', { exact: true })).toBeVisible()
    await rail.getByRole('button', { name: 'Chat', exact: true }).click()
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('dialog', { name: 'Search' }).getByRole('combobox').fill('Tasks')
    await page.getByRole('option', { name: /^Tasks\b/ }).first().click()
    await expect(panel.getByRole('button', { name: 'Task sources, Combined Tasks' })).toBeVisible()
    await rail.getByRole('button', { name: 'Chat', exact: true }).click()
    await expect(page.locator('#composer')).toHaveValue('Keep the local review draft')
    await rail.getByRole('button', { name: 'Tasks', exact: true }).click()
    await local.getByRole('button', { name: /Open Choose the finish/ }).click()
    await expect(panel.getByLabel('Task title', { exact: true })).toHaveValue('Choose the finish for the prototype')
    await expect(panel.getByRole('button', { name: here('Task sources, This Mac') })).toBeVisible()
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
