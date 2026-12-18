// Diagnostic observations for mac-remaining.md. Run with replay.py --mac.
// The last two checks assert the original sidebar and session requirements.
// Use the existing fictional clients. A completed run captures behavior to compare
// with the acceptance checks. It never treats a missing control as a passing fix.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { localSource } from '../electron/connection'
import { test, expect, jasper, otherChats, Fixture } from './support/fixture'
import { installStudio, base } from './support/studio'
import { createAction, type QuickAction, type QuickKind } from '../src/shared/quickActions'
import { eventNotice } from '../src/shared/notifications'
import { emptyThread } from '../src/shared/messages'
import { _electron as electron, type Page } from '@playwright/test'
type ReviewScope = typeof globalThis & {
  studioAttempts: number
  periodicReads: Map<number, () => void>
  probeAlerts: string[]
}

test.use({ withAgent: true, withWorkspace: true })

async function showFavorites(page: Page, tiles: QuickAction[]) {
  await page.evaluate((tiles) => {
    const p = JSON.parse(localStorage.getItem('hq.settings') ?? '{}')
    p.quickBoard = { tiles, pages: [] }
    localStorage.setItem('hq.settings', JSON.stringify(p))
  }, tiles)
  await page.reload()
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click({ timeout: 8000 })
  const more = page.getByRole('group', { name: 'More destinations' })
  await more.getByRole('button', { name: 'Favorites', exact: true }).press('Enter', { timeout: 6000 })
  const at = (i: number) => page.getByRole('article', { name: tiles[i].name, exact: true })
  await expect(at(0)).toBeVisible()
  return at
}

async function afterPaint(page: Page) {
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
}

test('G01 Project icon label dimensions', async ({ hq: { server, page, resize } }) => {
  server.projectLists.set('jasper', [{ id: 'book', slug: 'book', name: 'Book release', created_at: 100 }])
  server.projectRows.set('jasper/book', [{ id: 'jasper-side', title: 'Print run' }])
  await jasper(page)
  await resize(940, 832)
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  await drawer.getByRole('button', { name: 'Projects', exact: true }).click()
  await drawer.getByRole('button', { name: /^Book release/ }).click()
  await drawer.getByRole('button', { name: 'Appearance and new chat defaults' }).click()
  const target = drawer.getByText('Custom emoji', { exact: true })
  for (const colorScheme of ['light', 'dark'] as const)
    for (const [w, h] of [
      [940, 832],
      [520, 500],
    ]) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await resize(w, h)
      await expect(drawer.getByLabel('Custom project emoji')).toBeVisible({ timeout: 5000 })
      await drawer.getByLabel('Custom project emoji').scrollIntoViewIfNeeded()
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      })
      const result = await target.evaluate((label) => {
        const range = document.createRange()
        range.selectNodeContents(label)
        return {
          rows: [...new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top)))].length,
          rowWidth: label.closest('.row')?.getBoundingClientRect().width,
          textWidth: Math.round(label.parentElement!.getBoundingClientRect().width),
        }
      })
      console.log('G01', w, h, colorScheme, JSON.stringify(result))
    }
})

test('G03 G05 G06 Hermes command and mention menus', async ({ hq: { page, server } }) => {
  await jasper(page)
  const input = page.locator('#composer')
  for (const value of ['/mo', '/help', '@', '@fi', '@folder:', '@staged', '@diff', '@url:']) {
    await input.fill(value)
    await afterPaint(page)
    const entries = await page.getByRole('listbox').allTextContents()
    console.log(
      'G03/G05/G06',
      value,
      await page.getByRole('button', { name: 'Review chat command' }).count(),
      JSON.stringify(entries).slice(0, 90),
    )
  }
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

async function inspectSaved(page: Page, withGateway: boolean) {
  const gatewayId = await page.evaluate(async () => (await window.hq.call('gatewayList', undefined)).active)
  if (withGateway) expect(gatewayId).toBeTruthy()
  const a = withGateway
    ? { ...createAction('open-chat', 'main', 'jasper'), name: 'Review owner', gatewayId }
    : {
        ...createAction('new-chat', 'main', 'jasper'),
        name: 'Review folder',
        project: 'book',
        projectName: 'Book release',
      }
  const at = await showFavorites(page, [a])
  const act = at(0)
  const button = act.getByRole('button', { name: a.name, exact: true })
  const allowed = await button.isEnabled()
  if (allowed) await button.click()
  await afterPaint(page)
  console.log(
    withGateway ? 'G15' : 'G16',
    'enabled',
    allowed,
    'visible text',
    (await act.allTextContents()).join(' ').slice(0, 160),
  )
}
test('G16 A local project saved in Favorites', async ({ hq: { server, page } }) => {
  server.projectLists.set('jasper', [{ id: 'book', slug: 'book', name: 'Book release', created_at: 100 }])
  server.projectRows.set('jasper/book', [{ id: 'jasper-side', title: 'Print run' }])
  await jasper(page)
  await inspectSaved(page, false)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

test('G15 An action saved with the active gateway ID', async ({ hq: { app, page } }) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as ReviewScope).studioAttempts = 1
    })
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await inspectSaved(remote, true)
    expect(studio.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
  } finally {
    for (const ws of studio.gateway.clients) ws.terminate()
    studio.gateway.close()
  }
})

test('G22 Notification key classification', async () => {
  const prefs = {
    notifications: true,
    muted: [],
    muteUntil: {},
    showBody: false,
    approvalActions: true,
    disabledAlerts: [],
  }
  const t = { ...emptyThread('atlas'), sid: 'chat-42' }
  for (const key of ['credits.depleted', 'credits.restored'])
    for (const title of ['Update', 'Billing']) {
      const ev = {
        kind: 'chat',
        profile: 'atlas',
        sid: 'chat-42',
        type: 'notification.show',
        payload: { key, title },
        generation: 22,
        seq: 3,
      } as const
      console.log('G22', key, title, eventNotice(ev, t, prefs, 'Atlas', '')?.category)
    }
})
test.describe('Empty Hermes conversation', () => {
  test.use({ gatewayOffline: true })
  test('G02 First draft options for a connected Bot', async ({ hq: { page, server } }) => {
    server.threads.delete('default-main')
    server.modelReady = true
    await expect(page.getByRole('button', { name: /^Start Hermes/ })).toBeVisible()
    server.offline = false
    await page.getByRole('button', { name: /^Start Hermes(?: |$)/ }).click({ timeout: 5000 })
    const first = page.getByRole('button', { name: 'Draft a first question', exact: true })
    await expect(first).toBeVisible()
    console.log('G02', await first.evaluate((b) => b.parentElement!.innerText.slice(0, 200)))
    await first.click()
    console.log('G02 text', await page.locator('#composer').inputValue())
    expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
  })
})

test('G07–G14 Observe the commands offered in a fictional catalog without dispatching anything', async ({
  hq: { page, server },
}) => {
  const names = [
    '/model',
    '/reasoning',
    '/yolo',
    '/approvals',
    '/branch',
    '/queue',
    '/q',
    '/compress',
    '/btw',
    '/side',
    '/bg',
    '/background',
    '/fixture-plugin',
  ]
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'commands.catalog') return answer(profile, method, params)
    return {
      pairs: names.map((x) => [x, 'Fictional command']),
      categories: [],
      skills: {},
      plugin_commands: { '/fixture-plugin': {} },
    }
  }
  await jasper(page)
  const input = page.locator('#composer')
  for (const name of names) {
    const args =
      (
        {
          '/queue': ' list',
          '/q': ' clear',
          '/model': ' alternate',
          '/reasoning': ' high',
          '/branch': ' draft',
          '/btw': ' sample',
          '/bg': ' sample',
          '/side': ' sample',
          '/background': ' sample',
          '/fixture-plugin': ' preview',
        } as Record<string, string>
      )[name] || ''
    await input.fill(name + args)
    await page.getByRole('button', { name: 'Review chat command', exact: true }).click({ timeout: 5000 })
    const h = page.getByRole('heading', { name, exact: true })
    await expect(h).toBeVisible()
    const section = h.locator('..')
    console.log(
      'CATALOG',
      name,
      (await section.locator('button').allTextContents()).join(' | '),
      (await section.allTextContents()).join(' ').slice(0, 160),
    )
    await page.keyboard.press('Escape')
    await expect(h).toHaveCount(0)
  }
  expect(
    server.calls.filter((c) => ['prompt.submit', 'command.dispatch', 'slash.exec'].includes(c.method)),
  ).toHaveLength(0)
})

test('G04 G24 G25 Argument completion, skill completion, app zoom and refresh timing', async ({
  hq: { app, page, server },
}) => {
  await page.addInitScript(() => {
    const active: Map<number, () => void> = new Map()
    ;(globalThis as ReviewScope).periodicReads = active
    const schedule = window.setInterval.bind(window),
      cancel = window.clearInterval.bind(window)
    window.setInterval = ((fn: () => void, ms: number, ...args: unknown[]) => {
      const id = schedule(fn, ms, ...args)
      if (ms === 120000) active.set(id, fn)
      return id
    }) as typeof window.setInterval
    window.clearInterval = ((id: number) => {
      active.delete(id)
      return cancel(id)
    }) as typeof window.clearInterval
  })
  await page.reload()
  await jasper(page)
  const input = page.locator('#composer')
  for (const value of ['/model st', 'Use /no', 'Use /notes for this']) {
    await input.fill(value)
    await input.press('End')
    await afterPaint(page)
    console.log(
      'G04',
      value,
      JSON.stringify(await page.getByRole('listbox').allTextContents()),
      'command review button',
      await page.getByRole('button', { name: 'Review chat command' }).count(),
    )
  }
  const roles = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.items.flatMap(
      (i) => i.submenu?.items.map((x) => x.role?.toLowerCase()).filter((x) => x?.includes('zoom')) || [],
    ),
  )
  console.log('G24 zoom roles', roles)
  const calls = () =>
    server.calls.filter(
      (c) => c.method === 'model.options' && c.params.picker_usage === false && c.profile === 'jasper',
    ).length
  const before = calls()
  const timers = await page.evaluate(() => {
    const active = (globalThis as ReviewScope).periodicReads
    const visible = !document.hidden
    for (const fn of active.values()) fn()
    return { count: active.size, visible }
  })
  await afterPaint(page)
  console.log('G25 120-second timers', timers, 'catalog before', before, 'after simulated timer', calls())
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

test('G17–G21 Inspect Favorites controls and a saved cold preview without invoking external tools', async ({
  hq: { page, server },
}) => {
  server.threads.set('jasper-side', [{ role: 'assistant', text: 'Preview of a print job', row_id: 997 }])
  server.titles.set('jasper-side', 'Branch proof')
  server.sessionPreviews.set('jasper-side', 'Preview of a print job')
  await jasper(page)
  const kinds: QuickKind[] = [
    'send',
    'prompt',
    'tasks',
    'files-folder',
    'quick-ask',
    'chat-session',
    'gateway-status',
    'active-runs',
    'search',
  ]
  const tiles = kinds.map((kind, i) => ({
    ...createAction(kind, 'main', 'jasper'),
    name: 'Probe ' + i,
    ...(kind === 'chat-session' ? { sessionId: 'jasper-side', sessionTitle: 'Branch proof' } : {}),
    ...(kind === 'files-folder' ? { folderName: 'Sample', folderPath: '/Sample/Example' } : {}),
    ...(['send', 'prompt'].includes(kind) ? { message: 'Staged text', flag: true } : {}),
  }))
  const at = await showFavorites(page, tiles)
  await expect(at(5)).toBeVisible()
  for (const n of [5, 6, 7])
    console.log('CARD', tiles[n].kind, (await at(n).innerText()).split('\n').join(' | '))
  for (const n of [0, 1, 2, 3, 4]) {
    await at(n)
      .getByRole('button', { name: 'Edit Probe ' + n, exact: true })
      .click({ timeout: 4000 })
    const dialog = page.locator('.qa-dialog')
    await expect(dialog).toBeVisible({ timeout: 3000 })
    const labels = await dialog
      .locator('label')
      .evaluateAll((nodes) => nodes.map((n) => n.firstChild?.textContent?.slice(0, 30)))
    const filters = await dialog.getByLabel('Filter', { exact: true }).locator('option').allTextContents()
    console.log('EDITOR', tiles[n].kind, JSON.stringify(labels), JSON.stringify(filters))
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  await at(8).getByRole('button', { name: 'Probe 8', exact: true }).click({ timeout: 4000 })
  console.log(
    'SEARCH',
    JSON.stringify(
      await page
        .getByRole('dialog')
        .evaluateAll((nodes) =>
          nodes.map((n) => [n.getAttribute('aria-label'), n.textContent?.slice(0, 75)]),
        ),
    ),
  )
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

function favorites(page: Page, kinds: QuickKind[]) {
  return showFavorites(
    page,
    kinds.map((kind, i) => ({
      ...createAction(kind, 'main', 'jasper'),
      size: 'large',
      name: 'Review control ' + i,
    })),
  )
}

test('G23 Observe a background process close and the next supported event', async ({
  hq: { app, page, server },
}) => {
  await app.evaluate(({ Notification }) => {
    ;(globalThis as ReviewScope).probeAlerts = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      ;(globalThis as ReviewScope).probeAlerts.push(this.title)
    }
    Notification.prototype.close = function () {
      this.emit('close')
    }
  })
  const probe = () => app.evaluate(() => (globalThis as ReviewScope).probeAlerts.length)
  const answer = server.answer.bind(server)
  server.answer = (profile, method, p) =>
    method === 'process.list'
      ? {
          processes: [
            {
              session_id: 'print-80',
              command: 'Create monthly sample',
              status: 'failed',
              exit_code: 1,
              output_tail: 'No sample',
            },
          ],
        }
      : answer(profile, method, p)
  await jasper(page)
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...p, notifications: true }))
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: /^New chat/ }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  const start = server.calls.length,
    before = await probe()
  server.send('jasper', 'jasper-main', 'terminal.close', { process_id: 'print-80' })
  // Leave a short observation window before the supported control event. Only
  // the control event is a pass condition. Log the process lookup separately.
  await page.waitForTimeout(650)
  const mid = await probe()
  server.send('jasper', 'jasper-main', 'notification.show', {
    key: 'probe-work',
    kind: 'work',
    title: 'A sample is ready',
    message: 'Ready',
  })
  await expect.poll(probe, { timeout: 4500 }).toBeGreaterThan(before)
  console.log(
    'G23 process.list calls',
    server.calls.slice(start).filter((c) => c.method === 'process.list').length,
    'alert counts',
    before,
    mid,
    await probe(),
  )
})

test('G26 A third Bot has visible work in the same folder but does not own a project', async ({
  hq: { page, server },
}) => {
  for (const id of ['jasper', 'atlas', 'tulip']) {
    const title = 'Studio mark ' + id
    server.threads.set(id + '-side', [{ row_id: 35, role: 'assistant', text: title + ' is ready.' }])
    server.titles.set(id + '-side', title)
    if (id === 'jasper') {
      server.projectLists.set(id, [
        { id: 'book', slug: 'book', name: 'Book release', primary_path: '/Studio/Book/', created_at: 100 },
      ])
      server.projectRows.set(id + '/book', [{ id: id + '-side', title }])
    }
  }
  const answer = server.answer.bind(server)
  server.answer = (profile, method, p) => {
    const result = answer(profile, method, p) as { sessions?: { id: string }[] }
    if (method === 'session.list')
      for (const row of result.sessions ?? [])
        if (row.id === 'tulip-side')
          Object.assign(row, { cwd: '/Studio/Book/print', workspace: '/Studio/Book' })
    return result
  }
  await jasper(page)
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    p.sessionPrefs = { ...p.sessionPrefs, projectBots: { '/Studio/Book': 'atlas' } }
    localStorage.setItem('hq.settings', JSON.stringify(p))
  })
  await page.reload()
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  await drawer.getByRole('button', { name: 'All Bots', exact: true }).click()
  await expect(drawer).toContainText('Studio mark tulip')
  await drawer.getByRole('button', { name: 'Projects', exact: true }).press('Enter')
  await drawer.getByRole('button', { name: /^Book release/ }).press('Enter')
  await expect(drawer).toContainText('Studio mark jasper')
  const bot = drawer.getByLabel('Default Bot', { exact: true })
  const pref = await page.evaluate(
    () => JSON.parse(localStorage.getItem('hq.settings') || '{}').sessionPrefs?.projectBots?.['/Studio/Book'],
  )
  expect(pref).toBe('atlas')
  console.log(
    'G26',
    JSON.stringify({
      pref,
      options: await bot.locator('option').allTextContents(),
      selected: await bot.inputValue({ timeout: 3000 }),
      tulip: (await drawer.innerText()).includes('Studio mark tulip'),
      read: server.calls.filter((c) => c.method === 'projects.project_sessions').map((c) => c.profile),
    }),
  )
})
test.describe('Goal fixture', () => {
  test.use({ withTasks: true })
  test('G27 An overdue goal with one waiting task', async ({ hq: { page, dir } }) => {
    const local = localSource()
    if (!local) throw Error('This diagnostic needs the local Hermes task fixture.')
    // The add-on and database are the copies created by withTasks inside this temporary profile.
    const home = join(dir, '.hermes')
    execFileSync(local.python, [
      '-I',
      '-c',
      `
import sys
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import tasks
class FixtureStore(tasks.Store):
    def _schedule_title_work(self):
        pass
store=FixtureStore(Path(sys.argv[2])/'tasks.db')
book=store.create_goal({'title':'Bind sample book','due':'2026-11-01','lead':'jasper','why':'Approve the prototype.'})
mark=store.create(dict(title='Select the paper stock',goal=book['id'],due='2026-10-29',who='together',bot='jasper'),created_by='you',source={'kind':'app'})
store.update_route(mark['id'],mark['rev'],{'status':'needs_you','status_note':'Waiting on paper samples'},by='you')
`,
      join(home, 'plugins', 'hermes-hq-push'),
      join(home, 'plugin-data', 'hermes-hq-push'),
    ])
    await jasper(page)
    const a = await favorites(page, ['goal'])
    await expect(a(0)).toContainText('Bind sample book', { timeout: 7000 })
    console.log('G27', JSON.stringify((await a(0).innerText()).split('\n')))
  })
})

test('G28 An unavailable platform and a running session not opened in this window', async ({
  hq: { page, dir, server },
}) => {
  for (const folder of ['', 'profiles/jasper']) {
    await writeFile(
      join(dir, '.hermes', folder, 'gateway_state.json'),
      JSON.stringify({
        gateway_state: 'running',
        code_version: 'test',
        platforms: { sample_channel: { state: 'disconnected' } },
      }),
    )
  }
  const side = 'jasper-review-active'
  server.threads.set(side, [{ row_id: 23, role: 'assistant', text: 'Previous output' }])
  server.titles.set(side, 'Background print')
  server.liveSessions.add(side)
  server.active.set(side, 'working-11')
  await jasper(page)
  const a = await favorites(page, ['gateway-status', 'active-runs'])
  const facts = await page.evaluate(async () => ({
    status: await window.hq.call('gatewayInfo', { profile: 'jasper' }),
    sessions: await window.hq.call('sessions', { profile: 'jasper', scope: 'live' }),
  }))
  expect(facts.status.platforms.find((c) => c.label === 'sample_channel')?.state).toBe('disconnected')
  expect(facts.sessions.sessions?.find((c) => c.id === 'jasper-review-active')?.running).toBe(true)
  await expect(a(1)).toBeVisible()
  console.log(
    'G28 gateway state',
    JSON.stringify(facts.status.platforms),
    'running live elsewhere',
    true,
    'card contents',
    JSON.stringify([await a(0).innerText(), await a(1).innerText()]),
  )
})

test.describe('Original Mac requests', () => {
  test.use({ withWorkspace: false })
  test('QA01 A collapsed sidebar keeps pin order and a draft after restart', async ({
    hq: { page, app, server, dir, resize },
  }) => {
    await jasper(page)
    await resize(1200, 820)
    const rail = page.getByRole('navigation', { name: 'Workspace' })
    const more = rail.getByRole('button', { name: 'More', exact: true })
    const chat = rail.getByRole('button', { name: 'Chat', exact: true })
    const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
    await page.locator('#composer').fill('Jasper proof note')
    await page.getByRole('button', { name: 'Toggle compact sidebar' }).press('Enter')
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
    await expect(more).toBeVisible()
    await more.press('Shift+F10')
    await expect(item('Add to sidebar')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    // Use a gap between controls even when the available rail height changes.
    const point = await rail.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      for (let i = rect.y + rect.height / 2; i < rect.bottom - 10; i += 3) {
        const x = rect.x + rect.width / 2,
          target = document.elementFromPoint(x, i)
        if (target?.closest('nav.workspace-rail') && !target?.closest('button,[popover],.usage-limits'))
          return { x, y: i }
      }
    })
    if (!point) throw new Error('No blank area was available in the collapsed sidebar.')
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await expect(item('Sidebar settings…')).toBeVisible()
    await page.keyboard.press('Escape')
    await chat.click({ button: 'right' })
    await expect(item('Unpin from sidebar')).toBeDisabled()
    await item('Move down').press('Enter')
    const places = rail.locator('.place-bar [data-place]')
    await expect(places.nth(1)).toHaveAttribute('data-place', 'bots')
    const expected = await places.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-place')))
    await expect(page.locator('#composer')).toHaveValue('Jasper proof note')
    await page.reload()
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    await expect(places.nth(1)).toHaveAttribute('data-place', 'bots')
    await expect(page.locator('#composer')).toHaveValue('Jasper proof note')
    expect(await places.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-place')))).toEqual(
      expected,
    )
    // Reopen only the disposable profile. Keep its fixture gateway alive through the restart.
    await app.close()
    const home = join(dir, '.hermes')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HQ_BOT_TEST_HOME: dir,
      HQ_BOT_WORKSPACE_FIXTURE: '',
      HQ_BOT_HERMES: join(dir, 'hermes'),
      HQ_BOT_NAME: 'Alex Morgan',
      HERMES_HOME: home,
      HERMES_HQ_PUSH_DATA_DIR: join(home, 'plugin-data', 'hermes-hq-push'),
      HERMES_KANBAN_HOME: home,
      HERMES_KANBAN_BOARD: '',
      HERMES_KANBAN_DB: '',
      HERMES_KANBAN_ATTACHMENTS_ROOT: '',
    }
    delete env.ELECTRON_RUN_AS_NODE
    const reopened = await electron.launch({
      args: ['--use-mock-keychain', process.cwd()],
      env: env as Record<string, string>,
      timeout: 18000,
    })
    try {
      await reopened.evaluate(({ Notification }) => {
        Notification.prototype.show = () => {}
      })
      const next = await reopened.firstWindow()
      await expect(next.locator('.chat-title')).toContainText('Jasper')
      const pins = next.getByRole('navigation', { name: 'Workspace' }).locator('.place-bar [data-place]')
      await expect(pins.nth(1)).toHaveAttribute('data-place', 'bots')
      expect(await pins.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-place')))).toEqual(
        expected,
      )
      await expect(next.locator('#composer')).toHaveValue('Jasper proof note')
      expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
      console.log(
        'QA01 More, blank rail, last chat list protected, Escape and pinned page reorder. Same order and draft after reload and app restart.',
        JSON.stringify(expected),
      )
    } finally {
      await reopened.close()
    }
  })
  test('QA02 Two pages of hidden runs before a human chat titled cron', async ({
    hq: { page, server, resize },
  }) => {
    const answer = server.answer.bind(server)
    // Results use the real stored-session page size and a continuation cursor.
    const rows = Array.from({ length: 105 }, (_, i) => ({
      id: 'jasper-run-' + i,
      title: 'Automatic entry ' + i,
      started_at: 1700000000 + i,
      message_count: 1,
      unread: true,
      source: ['cron', 'tool', 'oneshot', 'subagent', 'kanban'][i % 5],
    }))
    rows.push({
      id: 'jasper-human',
      title: 'cron',
      started_at: 1699999999,
      message_count: 1,
      unread: false,
      source: 'gui',
    })
    const reads: number[] = []
    server.answer = (profile, method, p) => {
      if (profile === 'jasper' && method === 'session.list' && p.scope === 'stored' && !p.title && !p.query) {
        const start = Number(p.cursor || 0),
          end = start + (p.limit || 50)
        reads.push(start)
        return {
          scope: 'stored',
          sessions: rows.slice(start, end),
          next_cursor: end < rows.length ? String(end) : undefined,
        }
      }
      return answer(profile, method, p)
    }
    await jasper(page)
    await resize(520, 500)
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
    await page.locator('#composer').fill('Never send')
    await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
    const drawer = otherChats(page)
    await expect(drawer.getByText('cron', { exact: true }).first()).toBeVisible({ timeout: 4000 })
    await expect(drawer).not.toContainText('Automatic entry')
    expect([...new Set(reads)]).toEqual(expect.arrayContaining([0, 50, 100]))
    await drawer.getByLabel('Filter sessions').selectOption('scheduled')
    await expect(drawer.getByText('Automatic entry 0', { exact: true })).toBeVisible()
    await expect(drawer.getByText('Automatic entry 1', { exact: true })).toHaveCount(0)
    await drawer.getByLabel('Filter sessions').selectOption('oneOff')
    await expect(drawer.getByText('Automatic entry 2', { exact: true })).toBeVisible()
    await drawer.getByLabel('Filter sessions').selectOption('background')
    await expect(drawer.getByText('Automatic entry 1', { exact: true })).toBeVisible()
    await expect(drawer.getByText('Automatic entry 0', { exact: true })).toHaveCount(0)
    await drawer.getByLabel('Filter sessions').selectOption('all')
    await expect(drawer.getByText('cron', { exact: true }).first()).toBeVisible()
    const toggle = async () => {
      await drawer.getByRole('button', { name: /Sort and group chats/ }).click()
      await page.getByRole('menuitem', { name: 'Include in All chats', exact: true }).press('ArrowRight')
      await page.getByRole('menuitemcheckbox', { name: 'Background runs', exact: true }).press('Enter')
    }
    await toggle()
    await expect(drawer).toContainText('Automatic entry 0')
    await toggle()
    await expect(drawer.getByText('cron', { exact: true }).first()).toBeVisible()
    await expect(drawer).not.toContainText('Automatic entry')
    await drawer.getByRole('button', { name: 'All Bots', exact: true }).click()
    await expect(drawer.getByText('cron', { exact: true }).first()).toBeVisible({ timeout: 4000 })
    await expect(drawer).not.toContainText('Automatic entry')
    await expect(page.locator('#composer')).toHaveValue('Never send')
    expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
    console.log(
      'QA02 two full 50-row pages of runs before 5 more hidden and one human chat, source filters, opt-in on and off, and All Bots',
      JSON.stringify([...new Set(reads)]),
    )
  })
})
