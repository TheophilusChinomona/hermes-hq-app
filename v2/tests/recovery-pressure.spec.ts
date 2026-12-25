import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from '@playwright/test'
import type { WebSocket } from 'ws'
import { shellRoute } from '../src/shared/shells'
import { expect, isolateTestPointer, jasper, test, type Session } from './support/fixture'
import { gateway, openStudio, sid as studioId } from './support/open-claw'
import { services } from './support/services'

async function recordNotices({ app }: Session) {
  await app.evaluate(({ Notification }) => {
    const notices: string[] = []
    Reflect.set(globalThis, 'recoveryNotices', notices)
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      notices.push(this.body)
    }
    Notification.prototype.close = function () {
      this.emit('close')
    }
  })
  return () => app.evaluate((): string[] => Reflect.get(globalThis, 'recoveryNotices'))
}

test('an immediate textless completion flushes buffered words into one background alert and preview', async ({
  hq,
}) => {
  const { app, page, server } = hq
  await isolateTestPointer(app, page)
  const notices = await recordNotices(hq)
  await jasper(page)
  await page.getByTitle('Milo', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Milo')
  await page.locator('#composer').fill('Do not move this draft')
  // The active window would show a reply banner.
  await page.evaluate(() => { document.hasFocus = () => false })
  // Simulate a throttled paint cycle without delaying IPC or the real socket.
  // Poll the native notification rather than the renderer while frames are held.
  const resume = await page.evaluateHandle(() => {
    const frame = window.requestAnimationFrame
    const cancel = window.cancelAnimationFrame
    const held = new Map<number, FrameRequestCallback>()
    let id = 0
    window.requestAnimationFrame = (fn) => {
      held.set(--id, fn)
      return id
    }
    window.cancelAnimationFrame = (n) => {
      if (!held.delete(n)) cancel.call(window, n)
    }
    return () => {
      window.requestAnimationFrame = frame
      window.cancelAnimationFrame = cancel
      for (const fn of held.values()) window.requestAnimationFrame(fn)
    }
  })
  try {
    const emit = (type: string, data: Record<string, unknown>) =>
      server.send('jasper', 'jasper-main', type, data, 'proof-ready')
    emit('message.start', {})
    emit('message.delta', { text: 'Proof ', offset: 0, segment: 1 })
    emit('message.delta', { text: 'delivered', offset: 6, segment: 1 })
    emit('message.complete', { status: 'completed', persisted_turn: { final_assistant_row_id: 801 } })
    await expect.poll(notices).toEqual(['New reply'])
  } finally {
    await resume.evaluate((release) => release())
    await resume.dispose()
  }
  const row = page.locator('#bot-list .bot-button[data-profile="jasper"]').first()
  await expect(row.locator('.bot-text small')).toContainText('Proof delivered')
  await expect(row.locator('.unread-dot')).toHaveCount(1)
  await expect(page.locator('#composer')).toHaveValue('Do not move this draft')
  expect(await notices()).toEqual(['New reply'])
})

test('twenty seconds without the default profile leaves another socket and a live terminal intact', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(85_000)
  await isolateTestPointer(app, page)
  const sockets: WebSocket[] = []
  services(server, ({ path }) => (path === '/api/plugins/hermes-hq-push/status' ? { terminal: true } : 404))
  server.gateway.on('connection', (ws, req) => {
    if (!req.url?.startsWith(shellRoute + '?')) return
    sockets.push(ws)
    ws.send(JSON.stringify({ type: 'ready', shell: '/bin/zsh', offset: 0 }))
  })
  // Keep the simulated foreground stable. Exercise the real blur listeners explicitly at the end.
  await app.evaluate(({ BrowserWindow, dialog, systemPreferences }) => {
    const host = BrowserWindow.getAllWindows()[0]
    const handlers = host.listeners('blur')
    host.removeAllListeners('blur')
    Reflect.set(globalThis, 'blurTerminal', () => {
      for (const listener of handlers) listener.call(host)
    })
    host.isFocused = () => true
    host.isVisible = () => true
    host.isMinimized = () => false
    dialog.showMessageBoxSync = () => 1
    systemPreferences.canPromptTouchID = () => true
    systemPreferences.promptTouchID = async () => {}
  })
  await jasper(page)
  await page.locator('#composer').fill('Leave the format as it is')
  await page.evaluate(async () => {
    const page = crypto.randomUUID()
    await window.hq.call('shells', { action: 'allow' })
    const view = await window.hq.call('shells', { action: 'open', page })
    if (!view?.selected) throw Error('Missing fixture shell')
    await window.hq.call('shells', {
      action: 'attach',
      page,
      key: view.selected,
      size: { rows: 24, cols: 80 },
    })
  })
  await expect.poll(() => sockets.length).toBe(1)
  const healthy = server.sockets.get('jasper')!
  const failed = server.sockets.get('default')!
  const shouldHandle = server.gateway.shouldHandle.bind(server.gateway)
  let denied = 0
  server.gateway.shouldHandle = (req) => {
    if (req.url !== '/default') return shouldHandle(req)
    denied++
    return false
  }
  const start = server.calls.length
  try {
    failed.terminate()
    await delay(20_000)
    expect(denied).toBeGreaterThan(0)
    expect(denied).toBeLessThanOrEqual(5)
    expect(server.sockets.get('jasper') === healthy && healthy.readyState === 1).toBe(true)
    expect(sockets[0].readyState).toBe(1)
    sockets[0].send(JSON.stringify({ type: 'ping' }))
    server.send('jasper', 'jasper-main', 'approval.request', {
      prompt_id: 'isolated',
      command: 'Review fixture paper stock',
      choices: ['once', 'deny'],
    })
    await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText(
      'Review fixture paper stock',
    )
  } finally {
    server.gateway.shouldHandle = shouldHandle
  }
  await expect
    .poll(
      () => server.calls.slice(start).some((c) => c.profile === 'default' && c.method === 'runtime.describe'),
      { timeout: 36_000 },
    )
    .toBe(true)
  await expect(page.locator('.offline-toast')).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Leave the format as it is')
  expect(server.sockets.get('jasper') === healthy && healthy.readyState === 1).toBe(true)
  expect(server.calls.slice(start).filter((c) => c.method === 'approval.respond')).toHaveLength(0)
  expect(sockets).toHaveLength(1)
  expect(sockets[0].readyState).toBe(1)
  await app.evaluate(() => Reflect.get(globalThis, 'blurTerminal')())
  await expect.poll(() => sockets[0].readyState).toBe(3)
})

const title = (i: number) => 'Print sample ' + String(i).padStart(2, '0')
const key = (i: number) => 'jasper-print-' + i

async function openDirectory({ app, page, server }: Session, count: number, length: number) {
  await isolateTestPointer(app, page)
  const now = Math.floor(Date.now() / 1000)
  for (let i = 1; i <= count; i++) {
    server.titles.set(key(i), title(i))
    server.threads.set(
      key(i),
      Array.from({ length }, (_, n) => ({
        row_id: n + 1,
        timestamp: now - length + n,
        role: (length - n) % 2 ? 'assistant' : 'user',
        text:
          n === length - 1
            ? 'Proof ready for ' + title(i)
            : 'Sample ' + i + ', line ' + n + ' of the print brief.',
      })),
    )
  }
  // The stored picker has a 50-row page including the main chat. Exercise the live source as well.
  if (count === 50) server.liveSessions.add(key(50))
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  await expect(
    page.locator('#session-list .session-subject').filter({ hasText: /^Print sample / }),
  ).toHaveCount(count)
}

async function visit(page: Page, i: number) {
  await page
    .locator('#session-list .session-subject')
    .filter({ hasText: title(i) })
    .click()
  await expect(page.locator('.chat-name')).toHaveText(title(i))
  await expect(page.locator('.chat .message .bubble').last()).toContainText('Proof ready for ' + title(i))
}

test.describe('restored files', () => {
test.use({withAgent: true})
test('a saved side-chat attachment cannot leave through the main chat while opening', async ({hq}) => {
  const {page, server} = hq
  await openDirectory(hq, 2, 2)
  await visit(page, 1)
  const draft = page.locator('#composer')
  await draft.fill('Keep this proof on sample one')
  await draft.evaluate(el => {
    const files = new DataTransfer()
    files.items.add(new File(['fictional'], 'sample-one.txt', {type:'text/plain'}))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: files, bubbles:true, cancelable:true }))
  })
  await expect.poll(() => page.evaluate(async () =>
    (await window.hq.call('draftIndex',undefined)).flatMap(d => d.labels.map(f => f.name)))).toContain('sample-one.txt')
  await visit(page, 2)
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') ?? '{}')
    localStorage.setItem('hq.settings', JSON.stringify({...prefs, offlineChats:false}))
  })
  const answer = server.answer.bind(server)
  let unblock!: () => void
  const wait = new Promise<void>(resolve => { unblock = resolve })
  server.answer = (profile, method, params) =>
    method === 'session.resume' && params.session_id === key(1)
      ? wait.then(() => answer(profile,method,params)) : answer(profile,method,params)
  const {page: fresh} = await hq.relaunch()
  const field = fresh.locator('#composer')
  try {
    await fresh.getByRole('navigation', {name:'Workspace'}).getByRole('button', {name:'More',exact:true}).click()
    await fresh.getByRole('group', {name:'More destinations'}).getByRole('button', {name:'Sessions',exact:true}).click()
    await fresh.locator('#session-list .session-subject').filter({hasText:title(1)}).click({timeout:8000})
    await expect(field).toHaveValue('Keep this proof on sample one')
    await expect(fresh.locator('.attachment-tray')).toContainText('sample-one.txt')
    await field.press('Enter')
    // As on iPhone, a message sent while its chat opens waits in that chat.
    await expect(field).toHaveValue('')
    await expect(fresh.getByRole('region', { name: 'Queued messages' }))
      .toContainText('Keep this proof on sample one · sample-one.txt')
    expect(server.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(0)
  } finally {
    server.answer = answer
    unblock()
  }
  const sent = () => server.calls.filter(c => c.method === 'prompt.submit')
  await expect.poll(() => sent().length).toBe(1)
  expect(sent()[0].profile).toBe('jasper')
  expect(sent()[0].params.session_id).toBe(key(1))
  expect(sent()[0].params.text).toContain('Keep this proof on sample one')
  await expect(fresh.getByRole('region', { name: 'Queued messages' })).toHaveCount(0)
  await expect(fresh.locator('.chat-name')).toHaveText(title(1))
})
})

test('a full encrypted shelf reopens the selected side chat without reading 23 quiet histories', async ({
  hq,
}) => {
  test.slow()
  const { page, server } = hq
  await openDirectory(hq, 24, 2)
  for (let i = 1; i <= 24; i++) await visit(page, i)
  await page.locator('#composer').fill('This draft belongs to proof 24')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const shelf = await window.hq.call('recentChats', undefined)
        return [shelf?.selected, shelf?.chats.filter((c) => c.sid?.startsWith('jasper-print-')).length]
      }),
    )
    .toEqual(['jasper::' + key(24), 24])
  const start = server.calls.length
  const { page: fresh } = await hq.relaunch()
  await expect(fresh.locator('.chat-name')).toHaveText(title(24))
  await expect(fresh.locator('#composer')).toHaveValue('This draft belongs to proof 24')
  await expect(fresh.locator('.cached-chat')).toHaveCount(0)
  const sideReads = () =>
    server.calls
      .slice(start)
      .filter((c) => c.method === 'session.transcript' && c.params.session_id?.startsWith('jasper-print-'))
  await expect.poll(() => sideReads().length).toBeGreaterThan(0)
  // Wait for the normally slower profile preview queue before evaluating quiet history traffic.
  await expect
    .poll(() =>
      server.calls
        .slice(start)
        .some((c) => c.method === 'session.list' && c.profile === 'milo' && !!c.params.title),
    )
    .toBe(true)
  expect([...new Set(sideReads().map((c) => c.params.session_id))]).toEqual([key(24)])
  await expect(fresh.locator('.chat .message .bubble').last()).toContainText('Proof ready for ' + title(24))
})

test('returning through 50 chats preserves drafts and restores background approvals on reconnect', async ({
  hq,
}, info) => {
  const tours = process.env.HQ_RECOVERY_TOURS === '3' ? 3 : 1
  test.setTimeout(100_000 * tours + 40_000)
  const { page, server } = hq
  const notices = await recordNotices(hq)
  await openDirectory(hq, 50, 90)
  const box = page.locator('#composer')
  const client = await page.context().newCDPSession(page)
  const samples = []
  try {
    for (let tour = 0; tour < tours; tour++) {
      for (let i = 1; i <= 50; i++) {
        await visit(page, i)
        if (i === 1 && tour === 0) await box.fill('Keep the first proof')
        await expect(box).toHaveValue(i === 1 ? 'Keep the first proof' : '')
      }
      await client.send('HeapProfiler.collectGarbage')
      const { usedSize } = await client.send('Runtime.getHeapUsage')
      const { nodes, documents } = await client.send('Memory.getDOMCounters')
      samples.push({ tour: tour + 1, usedSize, nodes, documents, sockets: server.gateway.clients.size })
    }
    await info.attach('session-tours.json', {
      body: JSON.stringify(samples),
      contentType: 'application/json',
    })
    if (tours > 1) console.log('HQ session tours', JSON.stringify(samples))
  } finally {
    await client.detach()
  }
  const start = server.calls.length
  const resumed = () =>
    server.calls.slice(start).filter((c) => c.profile === 'jasper' && c.method === 'session.resume')
  // Hold background reads long enough for a second wave to overlap the first
  // if the scheduler releases slots before the gateway has replied.
  const answer = server.answer.bind(server)
  let active = 0
  let peak = 0
  server.answer = (profile, method, params) => {
    const result = answer(profile, method, params)
    if (profile !== 'jasper' || method !== 'session.resume' || params.session_id === key(50)) return result
    peak = Math.max(peak, ++active)
    return delay(100).then(() => {
      active--
      return result
    })
  }
  try {
    server.sockets.get('jasper')!.terminate()
    await expect.poll(() => resumed()[0]?.params.session_id, { timeout: 15_000 }).toBe(key(50))
    await expect
      .poll(
        () =>
          new Set(
            resumed()
              .map((c) => c.params.session_id)
              .filter((id) => id?.startsWith('jasper-print-')),
          ).size,
        { timeout: 20_000 },
      )
      .toBe(50)
    await expect.poll(() => active).toBe(0)
    expect(peak).toBeGreaterThan(0)
    expect(peak).toBeLessThanOrEqual(3)
    const pages = server.calls
      .slice(start)
      .filter((c) => c.method === 'session.transcript' && c.params.session_id?.startsWith('jasper-print-'))
    expect([...new Set(pages.map((c) => c.params.session_id))]).toEqual([key(50)])
  } finally {
    server.answer = answer
  }
  const frame = { prompt_id: 'proof-request', command: 'Review the first proof', choices: ['once', 'deny'] }
  server.send('jasper', key(1), 'approval.request', frame)
  server.send('jasper', key(1), 'approval.request', frame)
  await expect.poll(notices).toEqual(['Review an approval request'])
  await expect(box).toHaveValue('')
  await expect(page.getByRole('group', { name: 'Hermes request' })).toHaveCount(0)
  const beforeSelection = resumed().length
  await visit(page, 1)
  await expect
    .poll(() =>
      resumed()
        .slice(beforeSelection)
        .some((c) => c.params.session_id === key(1)),
    )
    .toBe(true)
  await expect(page.locator('.cached-chat')).toHaveCount(0)
  await expect(box).toHaveValue('Keep the first proof')
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText(frame.command)
  expect(await notices()).toEqual(['Review an approval request'])
  expect(server.calls.filter((c) => c.method === 'approval.respond' || c.method === 'prompt.submit')).toEqual(
    [],
  )
  await expect
    .poll(() => page.evaluate(async () => (await window.hq.call('recentChats', undefined))?.selected))
    .toBe('jasper::' + key(1))
  server.offline = true
  await page.reload()
  await expect(page.getByRole('button', { name: 'Offline · Reconnect' })).toBeEnabled()
  await expect(page.locator('.cached-chat')).toContainText('Last saved')
  await expect(box).toHaveValue('Keep the first proof')
  await expect(page.locator('.chat .message .bubble').last()).toContainText('Proof ready for ' + title(1))
  await expect(page.getByRole('group', { name: 'Hermes request' })).toHaveCount(0)
})

test.describe('waiting messages', () => {
test.use({ withAgent: true })
test('a message written during a held background resume waits for the fresh page and is sent once', async ({
  hq,
}) => {
  const { page, server } = hq
  await openDirectory(hq, 2, 2)
  await visit(page, 1)
  await visit(page, 2)
  const sid = key(1)
  server.threads.get(sid)!.at(-1)!.text = 'Revised ink order'
  server.sessionRevisions.set(sid, 2)
  const original = server.answer.bind(server)
  const release: Array<() => void> = []
  let waiting = true
  server.answer = (profile, method, params) => {
    const result = original(profile, method, params)
    if (waiting && method === 'session.resume' && params.session_id === sid)
      return new Promise((resolve) => release.push(() => resolve(result)))
    return result
  }
  const field = page.locator('#composer')
  const queue = page.getByRole('region', { name: 'Queued messages' })
  const sent = () => server.calls.filter((c) => c.method === 'prompt.submit')
  try {
    server.sockets.get('jasper')!.terminate()
    await expect.poll(() => release.length, { timeout: 15_000 }).toBeGreaterThan(0)
    await page
      .locator('#session-list .session-subject')
      .filter({ hasText: title(1) })
      .click()
    await expect(page.locator('.chat-name')).toHaveText(title(1))
    await field.fill('Check the revision first')
    await field.press('Enter')
    // As on iPhone, the message waits here until its chat is current.
    await expect(field).toHaveValue('')
    await expect(queue).toContainText('Check the revision first')
    expect(sent()).toHaveLength(0)
  } finally {
    waiting = false
    for (const resolve of release) resolve()
    server.answer = original
  }
  await expect(page.locator('.chat .message .bubble').filter({ hasText: 'Revised ink order' })).toBeVisible()
  await expect.poll(() => sent().length).toBe(1)
  expect(sent()[0].params.session_id).toBe(sid)
  expect(sent()[0].params.text).toContain('Check the revision first')
  await expect(queue).toHaveCount(0)
  expect(sent()).toHaveLength(1)
})
})

// Chromium under automation can retain a visible page after native hide.
// Exercise the stricter hidden-page branch once real window hiding is verified.
async function setHiddenPage(page: Page, hidden: boolean) {
  await page.evaluate((hide) => {
    if (hide) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    } else {
      Reflect.deleteProperty(document, 'visibilityState')
      Reflect.deleteProperty(document, 'hidden')
    }
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

test('OpenClaw recovers approvals that beat roster and history without reviving another session', async ({
  hq,
}) => {
  const studio = await gateway(false)
  try {
    const page = await openStudio(hq, studio)
    const notices = await recordNotices(hq)
    const owner = await hq.app.browserWindow(page)
    try {
      await page.locator('#composer').fill('Hold the sample')
      await owner.evaluate((win) => win.hide())
      await expect.poll(() => owner.evaluate((win) => win.isVisible())).toBe(false)
      await setHiddenPage(page, true)
      const prior = studio.auth.length
      const request = (id: string, command: string, sessionId = 'one') => ({
        sessionKey: studioId,
        id,
        expiresAtMs: Date.now() + 90_000,
        request: { agentId: 'main', sessionId, command, allowedDecisions: ['deny', 'allow-once'] },
      })
      const early = request('before-roster', 'Check the paper size')
      const pending = request('before-history', 'Check the ink level')
      const stale = request('other-session', 'Ignore this old job', 'replaced')
      const emitted = new Set<string>()
      // Before the first reply there is no restored session object. Before
      // the second it exists but its identity and revision are unconfirmed.
      // The fixture does not offer a list API to recover dropped events.
      for (const [method, frame] of [['agents.list', early], ['chat.history', pending]] as const) {
        const read = studio.methods[method]
        studio.methods[method] = (params) => {
          if (
            studio.auth.length > prior &&
            !emitted.has(method) &&
            (method !== 'chat.history' || params.sessionKey === studioId)
          ) {
            emitted.add(method)
            studio.event('exec.approval.requested', stale)
            studio.event('exec.approval.requested', frame)
            studio.event('exec.approval.requested', frame)
          }
          return read(params)
        }
      }
      studio.disconnect()
      const expected = ['Review an approval request', 'Review an approval request']
      await expect.poll(notices, { timeout: 20_000 }).toEqual(expected)
      expect([...emitted]).toEqual(['agents.list', 'chat.history'])
      await owner.evaluate((win) => win.show())
      await setHiddenPage(page, false)
      const prompt = page.getByRole('group', { name: 'OpenClaw request' })
      await expect(prompt).toContainText(early.request.command)
      await prompt.getByRole('button', { name: 'Next request · 2' }).click()
      await expect(prompt).toContainText(pending.request.command)
      await expect(page.locator('#composer')).toHaveValue('Hold the sample')
      expect(studio.auth.length).toBe(prior + 1)
      expect(await notices()).toEqual(expected)
      expect(studio.calls.filter((c) => c.method === 'approval.resolve' || c.method === 'chat.send')).toEqual([])
    } finally {
      await owner.dispose()
      // Close the client before the gateway so teardown can't trigger another reconnect.
      await page.close()
    }
    await studio.waitForDisconnect()
  } finally {
    studio.close()
  }
})

test('hidden OpenClaw reconnects, receives one reply and one approval, and keeps the draft on reveal', async ({
  hq,
}) => {
  const studio = await gateway(false)
  try {
    const page = await openStudio(hq, studio)
    const notices = await recordNotices(hq)
    const owner = await hq.app.browserWindow(page)
    try {
      await page.locator('#composer').fill('After the press check')
      await owner.evaluate((win) => win.hide())
      await expect.poll(() => owner.evaluate((win) => win.isVisible())).toBe(false)
      await setHiddenPage(page, true)
      await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('hidden')
      const signIns = studio.auth.length
      const start = studio.calls.length
      studio.disconnect()
      await expect
        .poll(
          () =>
            studio.calls
              .slice(start)
              .some((c) => c.method === 'chat.history' && c.params.sessionKey === studioId),
          { timeout: 20_000 },
        )
        .toBe(true)
      await expect(page.locator('.offline-toast')).toHaveCount(0)
      expect(await page.evaluate(() => document.visibilityState)).toBe('hidden')
      const message = { role: 'assistant', content: 'Printing is complete', timestamp: Date.now() }
      studio.messages.push(message)
      const reply = { sessionKey: studioId, runId: 'proof-run', seq: 1, state: 'final', message }
      studio.event('chat', reply)
      studio.event('chat', reply)
      await expect.poll(notices).toEqual(['New reply'])
      const request = {
        sessionKey: studioId,
        id: 'proof-check',
        expiresAtMs: Date.now() + 60_000,
        request: { agentId: 'main', command: 'Inspect the press', allowedDecisions: ['deny', 'allow-once'] },
      }
      studio.event('exec.approval.requested', request)
      studio.event('exec.approval.requested', request)
      await expect.poll(notices).toEqual(['New reply', 'Review an approval request'])
      await owner.evaluate((win) => win.show())
      await setHiddenPage(page, false)
      await expect(page.locator('#composer')).toHaveValue('After the press check')
      await expect(page.getByRole('group', { name: 'OpenClaw request' })).toContainText(
        request.request.command,
      )
      await expect(page.locator('.chat .message .bubble').filter({ hasText: message.content })).toHaveCount(1)
      expect(studio.auth.length).toBe(signIns + 1)
      expect(await notices()).toEqual(['New reply', 'Review an approval request'])
      expect(studio.calls.some((c) => c.method === 'approval.resolve' || c.method === 'chat.send')).toBe(
        false,
      )
    } finally {
      await owner.dispose()
      await page.close()
    }
    await studio.waitForDisconnect()
  } finally {
    studio.close()
  }
})
