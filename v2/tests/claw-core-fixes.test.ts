import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import Module, { createRequire } from 'node:module'
import test from 'node:test'
import { DirectoryReader } from '../electron/gatewayDirectory'
import { Files } from '../electron/files'
import { openClawOperations } from '../electron/openClawAccount'
import { OpenClawChat } from '../electron/openClawChat'
import { mergeDocument } from '../src/shared/sync'
import type { DesktopEvent } from '../src/shared/types'
import type { ViewerKind } from '../src/shared/utilityWindows'
import { macOnly } from './support/platform'

class FakeWebContents extends EventEmitter {
  destroyed = false
  sent: { channel: string; payload: unknown }[] = []
  session = {}
  isDestroyed() {
    return this.destroyed
  }
  send(channel: string, payload: unknown) {
    this.sent.push({ channel, payload })
  }
  setWindowOpenHandler() {}
}

class FakeBrowserWindow extends EventEmitter {
  destroyed = false
  webContents = new FakeWebContents()
  title = 'Demo Gateway'
  constructor(public options: Record<string, unknown>) {
    super()
  }
  isDestroyed() {
    return this.destroyed
  }
  isFocused() {
    return false
  }
  isVisible() {
    return true
  }
  isMinimized() {
    return false
  }
  isFullScreen() {
    return false
  }
  isMaximizable() {
    return false
  }
  isMinimizable() {
    return true
  }
  getNormalBounds() {
    return { width: 1000, height: 700, x: 0, y: 0 }
  }
  async loadFile() {
    queueMicrotask(() => this.emit('ready-to-show'))
  }
  show() {}
  focus() {}
  restore() {}
  close() {
    this.destroy()
  }
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.webContents.destroyed = true
    // Emit asynchronously to reproduce Chromium window teardown ordering.
    queueMicrotask(() => this.emit('closed'))
  }
}

async function loadUtilityWindows() {
  const loader = Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown
  }
  const original = loader._load
  loader._load = (request: string, parent: unknown, isMain: boolean) => {
    if (request === 'electron') {
      return {
        BrowserWindow: FakeBrowserWindow,
        dialog: { showMessageBoxSync: () => 1 },
        nativeTheme: { shouldUseDarkColors: false },
        systemPreferences: { getUserDefault: () => '' },
      }
    }
    return original(request, parent, isMain)
  }
  try {
    const req = createRequire(import.meta.url)
    return req('../electron/utilityWindows') as typeof import('../electron/utilityWindows')
  } finally {
    loader._load = original
  }
}

test('openClawOperations includes replyAudience and verifySession', () => {
  assert.equal(openClawOperations.has('replyAudience'), true)
  assert.equal(openClawOperations.has('verifySession'), true)
})

test('sync mergeDocument does not coerce a remote array into a plain object', () => {
  const merged = mergeDocument(
    'settings',
    { item: 'old' },
    { item: { a: 1, b: 2 } },
    { item: ['x', 'y'] },
  )
  assert.deepEqual(merged, { item: { a: 1, b: 2 } })
  const unchanged = mergeDocument(
    'settings',
    { item: 'old' },
    { item: 'old' },
    { item: ['x', 'y'] },
  )
  assert.deepEqual(unchanged, { item: ['x', 'y'] })
})

test('DirectoryReader drops current OpenClaw reference after roster and ignores reads after close', async () => {
  let closes = 0
  let creates = 0
  const reader = new DirectoryReader(
    () => {
      throw Error('unexpected Hermes client')
    },
    undefined,
    () => {
      creates++
      return {
        async roster() {
          return [{ id: 'otto', name: 'Otto', lastActive: 1 } as never]
        },
        close() {
          closes++
        },
      }
    },
  )
  const online = await reader.read(true)
  assert.equal(online.state, 'online')
  assert.equal(closes, 1)
  reader.close()
  assert.equal(closes, 1)
  const afterClose = await reader.read(true)
  assert.deepEqual(afterClose, { state: 'offline', bots: [] })
  assert.equal(creates, 1)
})

test('UtilityWindows keeps replacement viewer session alive and excludes destroying viewer from 12-window cap', macOnly, async () => {
  const { UtilityWindows } = await loadUtilityWindows()
  const owner = new FakeBrowserWindow({})
  const releases: { kind: ViewerKind; tools: string[]; stillOpen?: boolean }[] = []
  const utilities = new UtilityWindows(
    () => owner as never,
    '/app/index.html',
    () => {},
    (kind, tools, stillOpen) => releases.push({ kind, tools: [...tools], stillOpen }),
  )
  const bots = [
    { id: 'otto', name: 'Otto' },
    { id: 'herald', name: 'Herald' },
  ] as never
  // Fill up to the 12-window cap including one screen viewer.
    await utilities.command(owner.webContents as never, {
    action: 'open',
    view: { kind: 'screen', profile: 'otto', bots } as never,
  })
  for (let i = 0; i < 11; i++) {
    await utilities.command(owner.webContents as never, {
      action: 'open',
      view: {
        kind: 'file',
        profile: 'otto',
        bots,
        preview: { id: 'f-' + i, path: '/Users/me/' + i + '.txt', name: i + '.txt', mime: 'text/plain', bytes: 1 },
        viewer: { sid: 'agent:otto:main' },
      } as never,
    })
  }
  await utilities.command(owner.webContents as never, {
    action: 'open',
    view: { kind: 'screen', profile: 'herald', bots } as never,
  })
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  assert.equal(releases.length, 1)
  assert.equal(releases[0].kind, 'screen')
  assert.equal(releases[0].stillOpen, true)

  utilities.closeViewers()
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  assert.equal(releases.length, 2)
  assert.equal(releases[1].stillOpen, false)
})

test('ChatBrowser share command rejects a stale document generation and allows the current document', () => {
  const loader = Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown
  }
  const original = loader._load
  loader._load = (request: string, parent: unknown, isMain: boolean) => {
    if (request === 'electron') {
      return {
        BaseWindow: class {},
        dialog: {},
        session: { fromPath: () => ({}), fromPartition: () => ({}) },
        WebContentsView: class {},
      }
    }
    return original(request, parent, isMain)
  }
  let ChatBrowser: typeof import('../electron/browser').ChatBrowser
  try {
    const req = createRequire(import.meta.url)
    ChatBrowser = req('../electron/browser').ChatBrowser
  } finally {
    loader._load = original
  }
  const events: unknown[] = []
  const browser = new ChatBrowser(() => null, (event) => events.push(event))
  browser.register('scope-1', { profile: 'otto', sid: 'agent:otto:main' }, '/Users/me/demo', 'id-1', false)
  const tab = {
    id: 'tab-1',
    scope: 'scope-1',
    token: 'tok-1',
    document: 2,
    version: 1,
    sharing: false,
    view: {
      webContents: {
        isCrashed: () => false,
        isLoadingMainFrame: () => false,
        isDestroyed: () => false,
        getURL: () => 'https://example.com/',
      },
    },
  }
  ;(browser as unknown as { tabs: Map<string, unknown> }).tabs.set('tab-1', tab)
  assert.throws(
    () =>
      browser.command({
        action: 'share',
        id: 'tab-1',
        enabled: true,
        url: 'https://example.com/',
      } as never),
    /Choose the current page/,
  )
  assert.throws(
    () => browser.command({ action: 'share', id: 'tab-1', enabled: true, url: 'https://example.com/', document: 1 }),
    /Choose the current page/,
  )
  assert.equal(tab.sharing, false)
  browser.command({ action: 'share', id: 'tab-1', enabled: true, url: 'https://example.com/', document: 2 })
  assert.equal(tab.sharing, true)
  assert.deepEqual(events.at(-1), { kind: 'browser', id: 'tab-1', sharing: true })
  browser.command({ action: 'share', id: 'tab-1', enabled: false, url: 'https://example.com/' })
  assert.equal(tab.sharing, false)
})

test('OpenClaw 2026.12.17 retired-buffer final frame uses matching visible lifecycle terminalReply without weakening openclawDisplayContent', async () => {
  const profile = 'otto'
  const sid = 'agent:otto:main'
  const answer = 'The fictional library closes at six.'
  const runFixture = async () => {
    const events: DesktopEvent[] = []
    let onEvent: ((name: string, payload: unknown) => void) | undefined
    const chat = new OpenClawChat(
      (hooks) => {
        onEvent = hooks.onEvent
        return {
          ready: true,
          close() {},
          connect: async () => ({
            features: { methods: ['chat.send', 'chat.history', 'agents.list', 'sessions.list'] },
            policy: { maxPayload: 64000, attachments: { maxBytes: 100, maxImageBytes: 100 } },
            auth: { scopes: ['operator.read', 'operator.write'] },
          }),
          async request(method: string, params: Record<string, unknown> = {}) {
            if (method === 'agents.list')
              return { defaultId: profile, mainKey: 'main', agents: [{ id: profile, name: 'Otto' }] }
            if (method === 'sessions.list') return { sessions: [{ key: sid, agentId: profile }] }
            if (method === 'chat.history')
              return {
                sessionKey: sid,
                sessionId: 'sess-1',
                messages: [],
                sessionInfo: { agentId: profile, lifecycleRevision: 'r1' },
              }
            if (method === 'chat.send') return { status: 'started', runId: params.idempotencyKey }
            return { ok: true }
          },
        }
      },
      (event) => events.push(event),
      new Files('/Users/me', false),
    )
    await chat.roster()
    await chat.open({ profile, sid })
    return {
      chat,
      events,
      emit: (name: string, payload: unknown) => onEvent?.(name, payload),
      complete: (runId: string) =>
        events.find(
          (e): e is Extract<DesktopEvent, { kind: 'chat' }> =>
            e.kind === 'chat' && e.run === runId && e.type === 'message.complete',
        ),
    }
  }

  // Positive: retired buffer delta("") + visible lifecycle end + matching content with openclawDisplayContent: []
  {
    const f = await runFixture()
    await f.chat.send({ profile, sid, id: 'run-ok', text: 'Hours?', files: [] })
    f.emit('chat', { runId: 'run-ok', sessionKey: sid, agentId: profile, seq: 1, state: 'delta', deltaText: 'The fictional library' })
    f.emit('chat', { runId: 'run-ok', sessionKey: sid, agentId: profile, seq: 2, state: 'delta', deltaText: ' closes at six.' })
    f.emit('chat', { runId: 'run-ok', sessionKey: sid, agentId: profile, seq: 3, state: 'delta', deltaText: '', replace: true })
    f.emit('agent', {
      runId: 'run-ok',
      sessionKey: sid,
      agentId: profile,
      stream: 'lifecycle',
      data: { phase: 'end', terminalReply: { disposition: 'visible', text: answer } },
    })
    f.emit('chat', {
      runId: 'run-ok',
      sessionKey: sid,
      agentId: profile,
      seq: 4,
      state: 'final',
      stopReason: 'stop',
      message: { role: 'assistant', content: [{ type: 'text', text: answer }], openclawDisplayContent: [] },
    })
    assert.equal(f.complete('run-ok')?.payload.text, answer)
    f.chat.close()
  }

  // Negative 1: final with openclawDisplayContent: [] and no lifecycle/end still emits empty text
  {
    const f = await runFixture()
    await f.chat.send({ profile, sid, id: 'run-no-end', text: 'Hours?', files: [] })
    f.emit('chat', {
      runId: 'run-no-end',
      sessionKey: sid,
      agentId: profile,
      seq: 1,
      state: 'final',
      message: { role: 'assistant', content: [{ type: 'text', text: answer }], openclawDisplayContent: [] },
    })
    assert.equal(f.complete('run-no-end')?.payload.text, '')
    f.chat.close()
  }

  // Negative 2: disposition 'silent' still emits empty text
  {
    const f = await runFixture()
    await f.chat.send({ profile, sid, id: 'run-silent', text: 'Hours?', files: [] })
    f.emit('agent', {
      runId: 'run-silent',
      sessionKey: sid,
      agentId: profile,
      stream: 'lifecycle',
      data: { phase: 'end', terminalReply: { disposition: 'silent', text: answer } },
    })
    f.emit('chat', {
      runId: 'run-silent',
      sessionKey: sid,
      agentId: profile,
      seq: 1,
      state: 'final',
      message: { role: 'assistant', content: [{ type: 'text', text: answer }], openclawDisplayContent: [] },
    })
    assert.equal(f.complete('run-silent')?.payload.text, '')
    f.chat.close()
  }

  // Negative 3: mismatched message.content still emits empty text
  {
    const f = await runFixture()
    await f.chat.send({ profile, sid, id: 'run-mismatch', text: 'Hours?', files: [] })
    f.emit('agent', {
      runId: 'run-mismatch',
      sessionKey: sid,
      agentId: profile,
      stream: 'lifecycle',
      data: { phase: 'end', terminalReply: { disposition: 'visible', text: answer } },
    })
    f.emit('chat', {
      runId: 'run-mismatch',
      sessionKey: sid,
      agentId: profile,
      seq: 1,
      state: 'final',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Different text' }], openclawDisplayContent: [] },
    })
    assert.equal(f.complete('run-mismatch')?.payload.text, '')
    f.chat.close()
  }

  // Negative 4: untracked runId on lifecycle/end does not start a run
  {
    const f = await runFixture()
    f.emit('agent', {
      runId: 'untracked-run',
      sessionKey: sid,
      agentId: profile,
      stream: 'lifecycle',
      data: { phase: 'end', terminalReply: { disposition: 'visible', text: answer } },
    })
    assert.equal(f.events.some((e) => e.kind === 'chat' && e.run === 'untracked-run'), false)
    f.chat.close()
  }
})

test('the separate Settings window hears about this Mac, and not every chat event', async () => {
  const { reachesUtilities } = await loadUtilityWindows()
  assert.equal(reachesUtilities({ kind: 'userDeviceChanged' }), true)
  assert.equal(reachesUtilities({ kind: 'refresh', profile: 'default', tasks: true }), true)
  assert.equal(reachesUtilities({ kind: 'refresh', profile: 'default' }), false)
  assert.equal(reachesUtilities({ kind: 'connection', profile: 'default', state: 'online' }), false)
})
