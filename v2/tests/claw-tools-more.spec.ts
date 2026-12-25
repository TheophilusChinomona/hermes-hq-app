import { readFile } from 'node:fs/promises'
import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { studioSave, toolbox } from './support/open-claw-ui'

const resize = async (app: ElectronApplication, page: Page, width: number, height: number) => {
  const win = await app.browserWindow(page)
  try {
    await win.evaluate(
      (w, [width, height]) => {
        w.isFocused = () => true
        w.setSize(width, height)
      },
      [width, height],
    )
  } finally {
    await win.dispose()
  }
}
const clipboard = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText())

test('Session columns move with the arrows, and answered questions stay listed for the visit', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    let columns = [
      { id: 'todo', label: 'To do', description: 'Next up' },
      { id: 'doing', label: 'Doing', description: 'On the press' },
      { id: 'done', label: 'Done', description: 'Printed', fallback: true },
    ]
    let questions = ['Which paper?', 'Which ink?'].map((question, i) => ({
      id: 'q' + i,
      agentId: 'main',
      questions: [{ questionId: 'a', question, options: [{ label: 'Matte' }, { label: 'Gloss' }] }],
    }))
    const soon = Date.now() + 3_600_000
    Object.assign(studio.methods, {
      'workboard.cards.list': () => ({
        boards: [{ id: 'press', name: 'Press', kind: 'sessions' }],
        cards: [],
      }),
      'workboard.sessionsBoard.read': () => ({ board: { sessions: { columns } }, sessions: [] }),
      'workboard.sessionsBoard.update': ({ patch }: { patch: { columns: typeof columns } }) => {
        columns = patch.columns
        return { ok: true }
      },
      'question.list': () => ({ questions }),
      'question.resolve': ({ id }: { id: string }) => {
        questions = questions.filter((q) => q.id !== id)
        return { ok: true }
      },
      'doctor.memory.status': () => ({
        agentId: 'main',
        dreaming: {
          agentId: 'main',
          enabled: true,
          promotedToday: 3,
          timezone: 'UTC',
          phases: {
            light: { nextRunAtMs: soon, managedCronPresent: true },
            deep: { nextRunAtMs: soon + 1000, managedCronPresent: true },
            rem: { enabled: false },
          },
        },
      }),
    })
    const page = await openStudio(hq, studio, true)
    await resize(hq.app, page, 900, 760)
    const { open, click, item, view } = toolbox(page)
    await open('Manage Workboard')
    await item('Press').click()
    await click('Edit columns')
    const order = page.getByRole('group', { name: 'Column order' })
    await expect(order.getByRole('button', { name: 'Move up: To do' })).toBeDisabled()
    const up = order.getByRole('button', { name: 'Move up: Done' })
    await up.focus()
    await up.press('Enter')
    // Focus follows the column, so the same key moves it again.
    await expect(up).toBeFocused()
    await up.press('Enter')
    await page.screenshot({ path: info.outputPath('columns.png') })
    await click('Review changes')
    await expect(page.getByText('1. Done')).toBeVisible()
    await click('Edit columns')
    await expect.poll(() => columns.map((c) => c.id)).toEqual(['done', 'todo', 'doing'])

    await view('questions')
    await page.getByRole('button', { name: 'Matte', exact: true }).first().click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
    await click('Matte')
    const answered = page.locator('.section').filter({ hasText: 'Just answered' })
    await expect(answered).toContainText('Which paper?')
    await expect(answered).toContainText('Nova · Answered · Matte')
    studio.event('question.resolved', { id: 'q1', status: 'expired' })
    questions = []
    await expect(answered).toContainText('Expired', { timeout: 10000 })
    await page.screenshot({ path: info.outputPath('answered.png') })

    await view('dreaming')
    const scene = page.getByRole('region', { name: 'Dreaming status' })
    await expect(scene.getByRole('heading', { name: 'Dreaming active' })).toBeVisible()
    await expect(scene).toContainText('3 promoted · next sweep')
    await expect(scene.getByRole('listitem')).toHaveCount(3)
    await page.screenshot({ path: info.outputPath('dreaming-dark.png') })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('dreaming-light.png') })
    await resize(hq.app, page, 520, 560)
    expect(await scene.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  } finally {
    studio.close()
  }
})

test('Diagnostics calls a typed method, reads events and saves the filtered log and a profile', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    let cursor = 0
    Object.assign(studio.methods, {
      'press.count': ({ paper }: { paper: string }) => ({ paper, sheets: 12, token: 'fictional-secret' }),
      'diagnostics.cpuProfile': () => ({
        actualDurationMs: 5000,
        profile: { nodes: [{ id: 1 }], startTime: 0 },
      }),
      'logs.tail': () => ({
        file: '/Users/me/openclaw.log',
        cursor: ++cursor,
        lines: [
          '{"level":"error","msg":"Paper jam ' + cursor + '"}',
          '{"level":"info","msg":"Page ' + cursor + '"}',
        ],
      }),
    })
    const page = await openStudio(hq, studio, true)
    await resize(hq.app, page, 900, 760)
    const { open, click, item, button } = toolbox(page)
    await open('Gateway diagnostics')
    await click('Call a method')
    await page.getByLabel('Method', { exact: true }).fill('press')
    await click('press.count')
    await page.getByLabel('Params (JSON)').fill('{"paper":"cream"}')
    await page.screenshot({ path: info.outputPath('manual-call.png') })
    await click('Review changes')
    await click('Call a method')
    await expect(page.locator('.claw-text')).toContainText('"sheets": 12')
    expect(await page.locator('body').textContent()).not.toContain('fictional-secret')
    await click('Copy response')
    await expect.poll(() => clipboard(hq.app)).toContain('"paper": "cream"')
    await click('Gateway diagnostics')

    studio.event('press.finished', { sheets: 40, token: 'fictional-secret' })
    await item('Connection events').click()
    const event = page.getByRole('button', { name: /press\.finished/ })
    await event.click()
    await expect(event).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.claw-log-record')).toContainText('"sheets": 40')
    expect(await page.locator('body').textContent()).not.toContain('fictional-secret')
    await page.getByLabel('Filter events by name or payload…').fill('nothing here')
    await expect(page.getByText('No matching events')).toBeVisible()
    await click('Clear filters')
    await expect(event).toBeVisible()
    await page.screenshot({ path: info.outputPath('events.png') })
    await click('Clear')
    await expect(page.getByText('No events yet')).toBeVisible()
    await click('Gateway diagnostics')

    await item('Follow gateway logs').click()
    await expect(page.getByText('Page 1', { exact: true })).toBeVisible()
    await click('info')
    await expect(button('info')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByText('Page 1', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Paper jam 1', { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('logs.png') })
    await click('Pause updates')
    const file = info.outputPath('press.log')
    await studioSave(hq.app, page, file)
    await page.getByRole('button', { name: /^Export \(/ }).click()
    await click('Export log')
    await expect(page.getByText('File saved.')).toBeVisible()
    const saved = await readFile(file, 'utf8')
    expect(saved).toContain('Paper jam 1')
    expect(saved).not.toContain('Page 1')
    // The choice of levels is still there after the review.
    await expect(button('info')).toHaveAttribute('aria-pressed', 'false')
    await click('Gateway diagnostics')

    await click('Capture CPU profile')
    await click('Capture CPU profile')
    await expect(page.getByText('Captured 5000 ms CPU profile.')).toBeVisible()
    const profile = info.outputPath('press.cpuprofile')
    await studioSave(hq.app, page, profile)
    await click('Save profile')
    await click('Save profile')
    await expect(page.getByText('File saved.')).toBeVisible()
    expect(JSON.parse(await readFile(profile, 'utf8'))).toEqual({ nodes: [{ id: 1 }], startTime: 0 })
  } finally {
    studio.close()
  }
})

test('Terminals open as tabs and the live browser shares its address', async ({ hq }, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    let sessions = [
      { sessionId: 'one', title: 'Proofing', shell: '/bin/zsh', attached: false, owner: 'operator' },
      { sessionId: 'two', title: 'Inks', shell: '/bin/zsh', attached: true, owner: 'agent:main' },
    ]
    const image =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    Object.assign(studio.methods, {
      'terminal.list': () => ({ sessions }),
      'terminal.attach': ({ sessionId }: { sessionId: string }) => ({
        sessionId,
        buffer: 'Shell ' + sessionId + '\r\n',
        seq: 11,
      }),
      'terminal.input': () => ({ ok: true }),
      'terminal.resize': () => ({ ok: true }),
      'terminal.close': ({ sessionId }: { sessionId: string }) => {
        sessions = sessions.filter((s) => s.sessionId !== sessionId)
        return { ok: true }
      },
      'browser.request': ({ path }: { path: string }) =>
        path === '/'
          ? { running: true }
          : path === '/tabs'
            ? { tabs: [{ targetId: 'A', title: 'Proof', url: 'https://example.com/proof?sheet=2' }] }
            : path === '/screenshot'
              ? { data: image }
              : { ok: true },
    })
    const page = await openStudio(hq, studio, true)
    await resize(hq.app, page, 900, 760)
    const { open, click, item, apply, button } = toolbox(page)
    await open('Live workspace')
    await item('Terminal').click()
    await apply('Attach')
    const terminal = page.locator('.claw-live-terminal')
    const screen = (name: string) => terminal.getByRole('region', { name, exact: true })
    const tabs = terminal.getByRole('group', { name: 'Terminal sessions' })
    await expect(screen('Proofing')).toContainText('Shell one')
    await tabs.getByRole('button', { name: 'Inks Agent' }).click()
    const ask = page.getByRole('dialog', { name: 'Take over terminal “Inks”?' })
    await expect(ask).toContainText('This terminal belongs to an agent.')
    await page.screenshot({ path: info.outputPath('take-over.png') })
    await ask.getByRole('button', { name: 'Attach & Take Over' }).click()
    await expect(screen('Inks')).toContainText('Shell two')
    await expect(screen('Proofing')).toBeHidden()
    const sent = () =>
      studio.calls
        .filter((c) => c.method === 'terminal.input')
        .map((c) => [c.params.sessionId, c.params.data])
    await screen('Inks').locator('textarea').focus()
    await page.keyboard.type('a')
    await tabs.getByRole('button', { name: 'Proofing', exact: true }).click()
    await expect(screen('Proofing')).toContainText('Shell one')
    await screen('Proofing').locator('textarea').focus()
    await page.keyboard.type('b')
    await expect.poll(sent).toEqual([
      ['two', 'a'],
      ['one', 'b'],
    ])
    expect(studio.calls.filter((c) => c.method === 'terminal.attach')).toHaveLength(2)
    await page.screenshot({ path: info.outputPath('terminal-tabs.png') })
    await click('Close terminal session: Proofing')
    await page
      .getByRole('dialog', { name: 'Close terminal “Proofing”?' })
      .getByRole('button', { name: 'Close Terminal' })
      .click()
    await expect(tabs.getByRole('button', { name: 'Proofing', exact: true })).toHaveCount(0)
    await expect(screen('Inks')).toBeVisible()
    studio.event('terminal.exit', { sessionId: 'two', reason: 'detached' })
    await expect(terminal).toContainText('Another operator took control.')
    await expect(button('Take over')).toBeVisible()
    await click('Terminal')

    await click('Live workspace')
    await item('Browser').click()
    await apply('Watch tab')
    await hq.app.evaluate(({ shell }) => {
      const opened: string[] = []
      ;(globalThis as { opened?: string[] }).opened = opened
      shell.openExternal = async (url) => void opened.push(url)
    })
    await click('Copy URL')
    await expect.poll(() => clipboard(hq.app)).toBe('https://example.com/proof?sheet=2')
    await click('Open in your browser')
    await expect
      .poll(() => hq.app.evaluate(() => (globalThis as { opened?: string[] }).opened))
      .toEqual(['https://example.com/proof?sheet=2'])
    await page.screenshot({ path: info.outputPath('browser.png') })
  } finally {
    studio.close()
  }
})

test('Setup, search, configuration and pairing shortcuts work from their own pages and from Bot Info', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    Object.assign(studio.methods, {
      'webSearch.status': () => ({
        providers: [],
        route: { kind: 'managed', label: 'Managed', testable: true },
      }),
      'webSearch.test': () => ({ status: 'ok' }),
      'wizard.start': () => ({
        sessionId: 'w',
        step: { id: 's', type: 'confirm', title: 'Welcome to the studio' },
      }),
      'wizard.next': () => ({ done: true }),
      'wizard.cancel': () => ({ status: 'cancelled' }),
      'config.get': () => ({
        hash: 'h1',
        path: '/Users/me/.openclaw/openclaw.json',
        raw: '{}',
        configRevisionHash: 'aaaabbbbccccdddd',
        appliedConfigHash: '1111222233334444',
        warnings: [{ path: 'tools.web', message: 'The search provider is slow.' }],
        legacyIssues: [{ path: 'agent.model', message: 'Moved to agents.defaults.' }],
        sourceConfig: { tools: { web: {} } },
      }),
      'config.apply': () => ({ ok: true }),
      'device.pair.list': () => ({ paired: [] }),
      'device.pair.setupCode': () => ({
        setupId: 's',
        setupCode: 'fictional-code',
        expiresAtMs: Date.now() + 90_000,
      }),
      'device.pair.setupStatus': () => ({}),
    })
    const page = await openStudio(hq, studio, true)
    await resize(hq.app, page, 900, 760)
    const { open, click, item, view, apply } = toolbox(page)
    await open('Configuration editor')
    await expect(page.getByText('The search provider is slow.')).toBeVisible()
    await expect(page.getByText('agent.model · Moved to agents.defaults.')).toBeVisible()
    await expect(item('Pending unapplied changes')).toBeVisible()
    await page.screenshot({ path: info.outputPath('configuration.png') })
    await apply('Apply changes')
    await expect
      .poll(() => studio.calls.filter((c) => c.method === 'config.apply').map((c) => c.params))
      .toEqual([{ raw: '{}', baseHash: 'h1' }])

    await view('mcp')
    await click('Copy command: openclaw mcp doctor --probe')
    await expect.poll(() => clipboard(hq.app)).toBe('openclaw mcp doctor --probe')
    await page.screenshot({ path: info.outputPath('mcp.png') })

    await view('providers')
    await apply('Run full CLI onboarding wizard…')
    await expect(page.getByText('Welcome to the studio').first()).toBeVisible()
    await click('Model providers')

    await view('pairing')
    await hq.app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async (...args: unknown[]) => {
        const { buttons } = args.at(-1) as { buttons: string[] }
        return { response: buttons.indexOf('Copy node CLI command'), checkboxChecked: false }
      }
    })
    await click('Pair a new device')
    await page.getByLabel('Access').selectOption('node')
    await click('Review changes')
    await click('Pair a new device')
    await expect(page.getByRole('timer')).toHaveText(/Expires in 1:[0-2]\d/)
    await expect.poll(() => clipboard(hq.app)).toBe('openclaw node run --pair "fictional-code"')
    expect(await page.locator('body').textContent()).not.toContain('fictional-code')
    await page.screenshot({ path: info.outputPath('pairing.png') })

    await view('search')
    await click('Preview another model')
    await page.getByRole('textbox', { name: 'Model' }).fill('sample/proofreader')
    await page.locator('form').getByRole('button', { name: 'Preview another model' }).click()
    await apply('Test in chat')
    await expect(page.locator('.agent-top')).toHaveCount(0)
    await expect(page.locator('.chat-title')).toContainText(/New chat|Nova/)
    await expect(page.getByRole('button', { name: 'Model and controls for Nova' })).toHaveAttribute(
      'title',
      /proofreader/,
    )
    expect(studio.calls.some((c) => c.method === 'chat.send' || c.method === 'webSearch.test')).toBe(false)

    await page.getByRole('button', { name: 'Chat actions' }).press('Enter')
    await page.getByRole('menuitem', { name: 'Bot Info', exact: true }).press('Enter')
    const manage = page.getByRole('main', { name: 'Bot Info' })
    await manage.getByRole('tab', { name: 'Instructions' }).click()
    for (const name of ['Dreaming', 'Memory settings and search', 'Memory Import'])
      await expect(manage.getByRole('button', { name, exact: true })).toBeVisible()
    // This gateway has no wiki, so there is no way in to an empty page.
    await expect(manage.getByRole('button', { name: 'Memory Wiki', exact: true })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('bot-info.png') })
    await manage.getByRole('button', { name: 'Dreaming', exact: true }).click()
    await expect(page.getByRole('main', { name: 'Dreaming' })).toBeVisible()
  } finally {
    studio.close()
  }
})

test('Apply confirms itself after the gateway restarted and HQ connected again', async ({ hq }, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(90000)
  const studio = await gateway(false)
  let applied = false
  Object.assign(studio.methods, {
    'config.get': () => ({
      hash: 'h1',
      raw: '{}',
      sourceConfig: { tools: {} },
      configRevisionHash: 'new-hash',
      appliedConfigHash: applied ? 'new-hash' : 'old-hash',
    }),
    'config.apply': () => {
      applied = true
      studio.disconnect()
      return new Promise(() => {})
    },
  })
  try {
    const page = await openStudio(hq, studio, true)
    await resize(hq.app, page, 900, 760)
    const { open, item, apply } = toolbox(page)
    await open('Configuration editor')
    await expect(item('Pending unapplied changes')).toBeVisible()
    await apply('Apply changes')
    await expect(page.getByText('Configuration applied (gateway restarted).')).toBeVisible({ timeout: 40000 })
    await expect(item('Pending unapplied changes')).toHaveCount(0)
    expect(studio.calls.filter((c) => c.method === 'config.apply')).toHaveLength(1)
    await page.screenshot({ path: info.outputPath('applied.png') })
  } finally {
    studio.close()
  }
})
