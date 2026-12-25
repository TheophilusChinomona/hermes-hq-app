import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import Module, { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'
import { resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { authorizationPage } from '../electron/authorizationPage'
import { pageScript } from '../electron/browserPage'
import { inlinePageShell } from '../electron/inlinePage'
import { pageMetadata, publicAddress } from '../electron/linkPreview'
import { mcpCallback } from '../electron/mcpCallback'
import { noteLinks } from '../electron/openedFiles'
import { SSHPreview } from '../electron/sshPreview'
import { isLocalModelAPI, isLoopbackHost } from '../src/shared/browser'
import { inlinePageURL } from '../src/shared/inlinePage'
import { windows } from './support/platform'

type MockRequestHandler = ((details: Record<string, unknown>, cb: (res: Record<string, unknown>) => void) => void) | null

class MockSession extends EventEmitter {
  permissionCheck?: (...args: unknown[]) => boolean
  permissionRequest?: (...args: unknown[]) => void
  devicePermission?: (...args: unknown[]) => boolean
  displayMedia?: (...args: unknown[]) => void
  beforeRequestHandler: MockRequestHandler = null
  beforeSendHeadersHandler: MockRequestHandler = null
  errorHandler: ((details: Record<string, unknown>) => void) | null = null
  clearedStorage = 0
  clearedData = 0
  flushed = 0
  closedConnections = 0
  protocol = {
    handlers: new Map<string, (req: Request) => Response | Promise<Response>>(),
    handle: (scheme: string, fn: (req: Request) => Response | Promise<Response>) => {
      this.protocol.handlers.set(scheme, fn)
    },
    unhandle: (scheme: string) => {
      this.protocol.handlers.delete(scheme)
    },
  }
  webRequest = {
    onBeforeRequest: (filterOrFn: unknown, maybeFn?: unknown) => {
      this.beforeRequestHandler = (typeof filterOrFn === 'function' ? filterOrFn : maybeFn ?? null) as MockRequestHandler
    },
    onBeforeSendHeaders: (filterOrFn: unknown, maybeFn?: unknown) => {
      this.beforeSendHeadersHandler = (typeof filterOrFn === 'function' ? filterOrFn : maybeFn ?? null) as MockRequestHandler
    },
    onErrorOccurred: (_filter: unknown, fn?: (details: Record<string, unknown>) => void) => {
      this.errorHandler = fn ?? null
    },
  }
  setPermissionCheckHandler(fn: (...args: unknown[]) => boolean) {
    this.permissionCheck = fn
  }
  setPermissionRequestHandler(fn: (...args: unknown[]) => void) {
    this.permissionRequest = fn
  }
  setDevicePermissionHandler(fn: (...args: unknown[]) => boolean) {
    this.devicePermission = fn
  }
  setDisplayMediaRequestHandler(fn: (...args: unknown[]) => void) {
    this.displayMedia = fn
  }
  flushStorageData() {
    this.flushed++
  }
  async clearStorageData() {
    this.clearedStorage++
  }
  async clearData() {
    this.clearedData++
  }
  async clearCache() {}
  async clearAuthCache() {}
  async closeAllConnections() {
    this.closedConnections++
  }
}

class MockWebContents extends EventEmitter {
  id = 1
  destroyed = false
  currentURL = ''
  session: MockSession
  ipc = new EventEmitter()
  windowOpenHandler?: (details: { url: string; postBody?: unknown }) => { action: string }
  sent: { channel: string; payload: unknown }[] = []
  executed: string[] = []
  navigationHistory = {
    canGoBack: () => false,
    canGoForward: () => false,
    getAllEntries: () => [],
    getActiveIndex: () => 0,
    goBack: () => {},
    goForward: () => {},
    restore: async () => {},
  }
  constructor(session = new MockSession()) {
    super()
    this.session = session
  }
  isDestroyed() {
    return this.destroyed
  }
  isCrashed() {
    return false
  }
  isLoading() {
    return false
  }
  isLoadingMainFrame() {
    return false
  }
  isCurrentlyAudible() {
    return false
  }
  isDevToolsOpened() {
    return false
  }
  getURL() {
    return this.currentURL
  }
  getTitle() {
    return ''
  }
  getZoomFactor() {
    return 1
  }
  setAudioMuted() {}
  send(channel: string, payload: unknown) {
    this.sent.push({ channel, payload })
  }
  setWindowOpenHandler(fn: (details: { url: string; postBody?: unknown }) => { action: string }) {
    this.windowOpenHandler = fn
  }
  async loadURL(url: string) {
    this.currentURL = url
  }
  async executeJavaScript(code: string) {
    this.executed.push(code)
    return undefined
  }
  async executeJavaScriptInIsolatedWorld(_world: number, sources: { code: string }[]) {
    this.executed.push(...sources.map((s) => s.code))
    return { success: true }
  }
  focus() {}
  reload() {}
  stop() {}
  close() {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroyed')
  }
}

function makeElectronHarness() {
  const sessionsByPartition = new Map<string, { options: unknown; session: MockSession }>()
  const sessionsByPath = new Map<string, MockSession>()
  const windows: MockBrowserWindow[] = []
  const views: MockWebContentsView[] = []
  const dialogs: Record<string, unknown>[] = []
  const openedExternal: string[] = []

  class MockBrowserWindow extends EventEmitter {
    destroyed = false
    visible = true
    minimized = false
    focused = true
    title = 'Owner'
    loadedURL = ''
    loadedFile = ''
    webContents: MockWebContents
    contentView = {
      addChildView: () => {},
      removeChildView: () => {},
    }
    constructor(public options: Record<string, unknown> = {}) {
      super()
      const wp = (options.webPreferences ?? {}) as { session?: MockSession }
      this.webContents = new MockWebContents(wp.session ?? new MockSession())
      if (typeof options.title === 'string') this.title = options.title
      windows.push(this)
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return this.visible
    }
    isMinimized() {
      return this.minimized
    }
    isFocused() {
      return this.focused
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
      return { x: 0, y: 0, width: 1000, height: 700 }
    }
    getContentBounds() {
      return { x: 0, y: 0, width: 1000, height: 700 }
    }
    setTitle(next: string) {
      this.title = next
    }
    show() {
      this.visible = true
    }
    focus() {
      this.focused = true
    }
    restore() {
      this.minimized = false
    }
    async loadURL(url: string) {
      this.loadedURL = url
      this.webContents.currentURL = url
    }
    async loadFile(path: string) {
      this.loadedFile = path
      this.webContents.currentURL = pathToFileURL(resolve(path)).href
      queueMicrotask(() => this.emit('ready-to-show'))
    }
    close() {
      this.destroy()
    }
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      this.webContents.destroyed = true
      this.emit('closed')
    }
  }

  class MockWebContentsView {
    webContents: MockWebContents
    bounds = { x: 0, y: 0, width: 800, height: 600 }
    constructor(public options: Record<string, unknown> = {}) {
      const wp = (options.webPreferences ?? {}) as { session?: MockSession }
      this.webContents = new MockWebContents(wp.session ?? new MockSession())
      views.push(this)
    }
    setBounds(b: { x: number; y: number; width: number; height: number }) {
      this.bounds = b
    }
    getBounds() {
      return this.bounds
    }
  }

  const electronMock = {
    app: { getPath: () => '/tmp/hq-security-test' },
    BrowserWindow: MockBrowserWindow,
    BaseWindow: MockBrowserWindow,
    WebContentsView: MockWebContentsView,
    nativeTheme: { shouldUseDarkColors: false },
    systemPreferences: { getUserDefault: () => '' },
    dialog: {
      showMessageBox: async (_win: unknown, opts: Record<string, unknown>) => {
        dialogs.push(opts)
        return { response: 0 }
      },
      showMessageBoxSync: () => 1,
    },
    shell: {
      openExternal: async (url: string) => {
        openedExternal.push(url)
      },
    },
    session: {
      fromPartition: (name: string, options?: unknown) => {
        let entry = sessionsByPartition.get(name)
        if (!entry) {
          entry = { options, session: new MockSession() }
          sessionsByPartition.set(name, entry)
        }
        return entry.session
      },
      fromPath: (path: string) => {
        let s = sessionsByPath.get(path)
        if (!s) {
          s = new MockSession()
          sessionsByPath.set(path, s)
        }
        return s
      },
    },
  }

  function loadModule<T>(specifier: string): T {
    const loader = Module as unknown as {
      _load: (request: string, parent: unknown, isMain: boolean) => unknown
    }
    const req = createRequire(import.meta.url)
    const resolved = req.resolve(specifier)
    delete req.cache[resolved]
    const original = loader._load
    loader._load = (request: string, parent: unknown, isMain: boolean) => {
      if (request === 'electron') return electronMock
      return original(request, parent, isMain)
    }
    try {
      return req(specifier) as T
    } finally {
      loader._load = original
    }
  }

  return {
    electronMock,
    MockBrowserWindow,
    sessionsByPartition,
    sessionsByPath,
    windows,
    views,
    dialogs,
    openedExternal,
    loadModule,
  }
}

function emitEvent(emitter: EventEmitter, event: string, extra: Record<string, unknown> = {}) {
  let prevented = false
  emitter.emit(event, { ...extra, preventDefault: () => { prevented = true } })
  return prevented
}

function invokeWebRequest(handler: MockRequestHandler, details: Record<string, unknown>) {
  assert.ok(handler, 'Expected webRequest handler to be registered')
  let result: Record<string, unknown> = {}
  handler(details, (r) => {
    result = r
  })
  return result
}

test('CloudDesktop blocks off-domain navigation bypass, IP/private hosts, subframes, and mismatched webapp_url', async (t) => {
  const harness = makeElectronHarness()
  const mod = harness.loadModule<typeof import('../electron/cloudDesktop')>('../electron/cloudDesktop')
  const base = 'https://studio.agents.nousresearch.com'
  const desktop = 'https://desk.agents.nousresearch.com'

  assert.equal(mod.validCloudDesktopAddress(base, 'https://studio.agents.nousresearch.com/app'), true)
  assert.equal(mod.validCloudDesktopAddress(base, 'https://desk.agents.nousresearch.com/work'), true)
  assert.equal(mod.validCloudDesktopAddress(base, 'https://portal.nousresearch.com/billing'), false)
  assert.equal(mod.validCloudDesktopAddress(base, 'https://evil.example/work'), false)
  assert.equal(mod.validCloudDesktopAddress('https://lab.nousresearch.com', 'https://other.nousresearch.com/'), false)

  assert.equal(mod.cloudDesktopAllowedNavigation(desktop + '/session', desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedNavigation('https://portal.nousresearch.com/login', desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedNavigation('https://team.cloudflareaccess.com/cdn-cgi/access/login', desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedNavigation('https://accounts.google.com/o/oauth2/v2/auth', desktop, base), true)
  for (const bad of [
    'https://phishing.example/login',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/',
    'https://printer.local/',
    'https://box.tail1234.ts.net/',
    'https://router.home.arpa/',
    'http://desk.agents.nousresearch.com/',
    'https://desk.agents.nousresearch.com:8443/',
    'data:text/html,<script>alert(1)</script>',
    'javascript:alert(1)',
  ]) {
    assert.equal(mod.cloudDesktopAllowedNavigation(bad, desktop, base), false, bad)
  }

  assert.equal(mod.cloudDesktopAllowedSubframe('about:blank', desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedSubframe('about:srcdoc', desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedSubframe(`blob:${desktop}/item`, desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedSubframe('blob:https://evil.example/item', desktop, base), false)
  assert.equal(mod.cloudDesktopAllowedSubframe('https://evil.example/frame', desktop, base), false)

  assert.equal(mod.cloudDesktopAllowedRequest({ url: 'wss://desk.agents.nousresearch.com/ws', resourceType: 'webSocket' }, desktop, base), true)
  assert.equal(mod.cloudDesktopAllowedRequest({ url: 'wss://evil.example/ws', resourceType: 'webSocket' }, desktop, base), false)
  assert.equal(mod.cloudDesktopAllowedRequest({ url: 'ws://desk.agents.nousresearch.com/ws', resourceType: 'webSocket' }, desktop, base), false)
  assert.equal(mod.cloudDesktopAllowedRequest({ url: 'https://169.254.169.254/latest', resourceType: 'xhr' }, desktop, base), false)
  assert.equal(mod.cloudDesktopAllowedRequest({ url: 'https://node.tail1234.ts.net/api', resourceType: 'xhr' }, desktop, base), false)

  const originalFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  // Mismatched webapp_url must be rejected.
  globalThis.fetch = async () => Response.json({ webapp_url: 'https://portal.nousresearch.com/billing' })
  const cloud = new mod.CloudDesktop()
  await assert.rejects(
    cloud.open({ id: 'agent-1', name: 'Marble', status: 'running', address: base, env: [], diskChoices: [] }, 'acct-1', new AbortController().signal),
    /unexpected hosted desktop address/,
  )

  // Valid documented desktop host opens hardened window with devTools: false and navigation/request guards.
  globalThis.fetch = async () => Response.json({ webapp_url: desktop + '/work' })
  await cloud.open({ id: 'agent-1', name: 'Marble', status: 'running', address: base, env: [], diskChoices: [] }, 'acct-1', new AbortController().signal)
  const win = harness.windows.at(-1)!
  const wp = win.options.webPreferences as Record<string, unknown>
  assert.equal(wp.devTools, false)
  assert.equal(wp.disableDialogs, true)
  assert.equal(wp.webSecurity, true)
  assert.equal(wp.sandbox, true)
  assert.equal(wp.contextIsolation, true)
  assert.equal(wp.nodeIntegration, false)
  assert.equal(wp.webviewTag, false)

  // Even after hopping to portal.nousresearch.com (previously triggered the from.hostname !== address.hostname bypass),
  // arbitrary HTTPS and loopback/private targets are still blocked on navigate, redirect, and subframe navigate.
  win.webContents.currentURL = 'https://portal.nousresearch.com/oauth'
  assert.equal(emitEvent(win.webContents, 'will-navigate', { url: 'https://phishing.example/' }), true)
  assert.equal(emitEvent(win.webContents, 'will-navigate', { url: 'https://127.0.0.1/' }), true)
  assert.equal(emitEvent(win.webContents, 'will-redirect', { isMainFrame: true, url: 'https://phishing.example/' }), true)
  assert.equal(emitEvent(win.webContents, 'will-redirect', { isMainFrame: false, url: 'https://phishing.example/frame' }), true)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'https://phishing.example/frame' }), true)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'about:blank' }), false)
  assert.equal(emitEvent(win.webContents, 'will-attach-webview'), true)
  assert.equal(emitEvent(win, 'page-title-updated'), true)

  const site = wp.session as MockSession
  assert.equal(invokeWebRequest(site.beforeRequestHandler, { url: 'https://169.254.169.254/latest', resourceType: 'xhr' }).cancel, true)
  assert.equal(invokeWebRequest(site.beforeRequestHandler, { url: 'https://phishing.example/', resourceType: 'mainFrame' }).cancel, true)
  assert.equal(invokeWebRequest(site.beforeRequestHandler, { url: desktop + '/work', resourceType: 'mainFrame' }).cancel, false)

  win.destroy()
  assert.equal(site.beforeRequestHandler, null)
})

test('ReDoS regression: openedFiles.noteLinks and linkPreview.pageMetadata handle 100 KB+ adversarial inputs in < 50 ms', () => {
  const repeatedBrackets = '['.repeat(120_000)
  const startBrackets = performance.now()
  assert.equal(noteLinks(repeatedBrackets, '/work/index.md', '/work').size, 0)
  const bracketsMs = performance.now() - startBrackets
  assert.ok(bracketsMs < 50, `noteLinks took ${bracketsMs.toFixed(2)} ms on 120 KB repeated '['`)

  const openLinks = '[a](' + ' '.repeat(120_000) + '\n' + '[a'.repeat(60_000)
  const startOpen = performance.now()
  assert.equal(noteLinks(openLinks, '/work/index.md', '/work').size, 0)
  const openMs = performance.now() - startOpen
  assert.ok(openMs < 50, `noteLinks took ${openMs.toFixed(2)} ms on 240 KB malformed links`)

  // Multiline reference links and normal inline links still resolve properly.
  const validNote = '[Summary](notes.md)\n[ref]:\n  agenda.txt\n'
  assert.deepEqual([...noteLinks(validNote, '/work/index.md', '/work').keys()], ['notes.md', 'agenda.txt'])

  const unclosedScripts = '<script>'.repeat(18_000) // 144 KB
  const startScript = performance.now()
  assert.deepEqual(pageMetadata(unclosedScripts), { title: '', icon: '' })
  const scriptMs = performance.now() - startScript
  assert.ok(scriptMs < 50, `pageMetadata took ${scriptMs.toFixed(2)} ms on 144 KB unclosed <script>`)

  const unclosedLinks = '<link '.repeat(24_000) // 144 KB
  const startLink = performance.now()
  assert.deepEqual(pageMetadata(unclosedLinks), { title: '', icon: '' })
  const linkMs = performance.now() - startLink
  assert.ok(linkMs < 50, `pageMetadata took ${linkMs.toFixed(2)} ms on 144 KB unclosed <link `)

  const unclosedTitles = '<title '.repeat(20_000) + '<script>' + '</script '.repeat(16_000)
  const startTitle = performance.now()
  assert.deepEqual(pageMetadata(unclosedTitles), { title: '', icon: '' })
  const titleMs = performance.now() - startTitle
  assert.ok(titleMs < 50, `pageMetadata took ${titleMs.toFixed(2)} ms on adversarial <title>/<script>`)

  assert.deepEqual(
    pageMetadata('<script><title>Spoof</title></script><meta property="og:title" content="Real &amp; Safe"><link rel="icon" href="/icon.png">'),
    { title: 'Real & Safe', icon: '/icon.png' },
  )
  assert.deepEqual(pageMetadata('<script><title>Unclosed spoof</title>'), { title: '', icon: '' })
  assert.equal(publicAddress('1.1.1.1'), true)
  assert.equal(publicAddress('127.0.0.1'), false)
})

test('desktop file access is limited to the app entry and its bundled assets', () => {
  const { allowedDesktopFile } = makeElectronHarness().loadModule<typeof import('../electron/tileWindow')>('../electron/tileWindow')
  const index = resolve('/HQ Preview.app/Contents/Resources/app.asar/dist/renderer/index.html')
  const url = pathToFileURL(index)
  assert.equal(allowedDesktopFile(url.href, 'mainFrame', index), true)
  assert.equal(allowedDesktopFile(new URL('assets/app.js', url).href, 'script', index), true)
  assert.equal(allowedDesktopFile(url.href, 'subFrame', index), false)
  assert.equal(allowedDesktopFile(new URL('tiles.html', url).href, 'mainFrame', index), false)
  assert.equal(allowedDesktopFile(new URL('../electron/main.cjs', url).href, 'script', index), false)
  assert.equal(allowedDesktopFile('file:///etc/passwd', 'xhr', index), false)
})

test('TileWindow uses isolated memory-only partition, denies all permissions/egress, and cleans up on close', async () => {
  const harness = makeElectronHarness()
  const mod = harness.loadModule<typeof import('../electron/tileWindow')>('../electron/tileWindow')

  const rootDir = resolve('/app/dist/renderer')
  assert.equal(mod.allowedTileRequest(pathToFileURL(resolve(rootDir, 'tiles.html')).href, rootDir), true)
  assert.equal(mod.allowedTileRequest(pathToFileURL(resolve(rootDir, 'assets/app.js')).href, rootDir), true)
  assert.equal(mod.allowedTileRequest('file:///etc/passwd', rootDir), false)
  assert.equal(mod.allowedTileRequest(pathToFileURL(resolve(rootDir, '../electron/main.cjs')).href, rootDir), false)
  assert.equal(mod.allowedTileRequest('https://example.com/beacon', rootDir), false)
  assert.equal(mod.allowedTileRequest('ws://127.0.0.1:8080/', rootDir), false)

  const events: unknown[] = []
  const tileWindow = new mod.TileWindow((e) => events.push(e))
  assert.equal(await tileWindow.apply({ action: 'open', id: 'board-1' }), true)

  assert.equal(harness.sessionsByPartition.size, 1)
  const [[partitionName, { options, session: isolated }]] = [...harness.sessionsByPartition.entries()]
  assert.match(partitionName, /^hq-tile-window-[0-9a-f-]{36}$/)
  assert.deepEqual(options, { cache: false })

  // Permission / device / displayMedia / download denials.
  assert.equal(isolated.permissionCheck?.(), false)
  let permAnswer: boolean | undefined
  isolated.permissionRequest?.({}, 'media', (allow: boolean) => { permAnswer = allow })
  assert.equal(permAnswer, false)
  assert.equal(isolated.devicePermission?.(), false)
  let mediaAnswer: unknown = 'unset'
  isolated.displayMedia?.({}, (streams: unknown) => { mediaAnswer = streams })
  assert.equal(mediaAnswer, null)
  assert.equal(emitEvent(isolated, 'will-download'), true)

  // Egress blocking via onBeforeRequest.
  assert.equal(invokeWebRequest(isolated.beforeRequestHandler, { url: 'https://example.com/exfil' }).cancel, true)
  assert.equal(invokeWebRequest(isolated.beforeRequestHandler, { url: 'file:///etc/passwd' }).cancel, true)
  const win = harness.windows.at(-1)!
  assert.equal(invokeWebRequest(isolated.beforeRequestHandler, { url: pathToFileURL(resolve(win.loadedFile)).href }).cancel, false)

  // webPreferences & window/webContents guards.
  const wp = win.options.webPreferences as Record<string, unknown>
  assert.equal(wp.session, isolated)
  assert.equal(wp.sandbox, true)
  assert.equal(wp.contextIsolation, true)
  assert.equal(wp.nodeIntegration, false)
  assert.equal(wp.webSecurity, true)
  assert.equal(wp.webviewTag, false)
  assert.equal(wp.disableDialogs, true)
  assert.equal(wp.devTools, false)
  assert.equal(emitEvent(win, 'page-title-updated'), true)
  assert.equal(emitEvent(win.webContents, 'will-attach-webview'), true)
  assert.equal(emitEvent(win.webContents, 'will-navigate', { url: 'https://example.com/' }), true)
  assert.equal(emitEvent(win.webContents, 'will-redirect', { url: 'https://example.com/' }), true)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: true, url: 'https://example.com/' }), true)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: true, url: pathToFileURL(resolve(win.loadedFile)).href }), false)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'about:srcdoc' }), false)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'about:blank' }), false)
  assert.equal(emitEvent(win.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'https://example.com/' }), true)

  win.destroy()
  assert.equal(isolated.beforeRequestHandler, null)
  assert.equal(isolated.clearedStorage, 1)
})

test('inlinePageShell disables HTMLInputElement.prototype.showPicker and resists prototype tampering', () => {
  const scriptMatch = inlinePageShell.match(/<script>([\s\S]*)<\/script>/)
  assert.ok(scriptMatch, 'inlinePageShell should contain an inline script')

  const listeners = new Map<string, Set<(e: unknown) => void>>()
  const posted: unknown[] = []
  let written = ''
  const parentProxy = {
    postMessage(data: unknown, target: string) {
      posted.push([data, target])
    },
  }

  class FakeEvent {
    defaultPrevented = false
    immediateStopped = false
    isTrusted = true
    private path: unknown[]
    constructor(path: unknown[] = []) {
      this.path = path
    }
    preventDefault() {
      this.defaultPrevented = true
    }
    stopImmediatePropagation() {
      this.immediateStopped = true
    }
    composedPath() {
      return this.path
    }
  }
  class FakeKeyboardEvent extends FakeEvent {
    private _key: string
    constructor(key: string) {
      super()
      this._key = key
    }
    get key() {
      return this._key
    }
  }
  class FakeMessageEvent extends FakeEvent {
    private _source: unknown
    private _data: unknown
    constructor(source: unknown, data: unknown) {
      super()
      this._source = source
      this._data = data
    }
    get source() {
      return this._source
    }
    get data() {
      return this._data
    }
  }
  class FakeFileList {
    private _len: number
    constructor(len: number) {
      this._len = len
    }
    get length() {
      return this._len
    }
  }
  class FakeDataTransfer {
    private _files: FakeFileList
    constructor(count: number) {
      this._files = new FakeFileList(count)
    }
    get files() {
      return this._files
    }
  }
  class FakeDragEvent extends FakeEvent {
    private _dt: FakeDataTransfer
    constructor(count: number) {
      super()
      this._dt = new FakeDataTransfer(count)
    }
    get dataTransfer() {
      return this._dt
    }
  }
  class FakeClipboardEvent extends FakeEvent {
    private _cd: FakeDataTransfer
    constructor(count: number) {
      super()
      this._cd = new FakeDataTransfer(count)
    }
    get clipboardData() {
      return this._cd
    }
  }
  class FakeElement {
    constructor(private selectorMatch: string) {}
    matches(selector: string) {
      return selector.includes(this.selectorMatch)
    }
    querySelector() {
      return null
    }
  }
  class FakeHTMLElement extends FakeElement {
    get innerText() {
      return ''
    }
  }
  class FakeHTMLInputElement extends FakeHTMLElement {
    showPicker() {
      return 'opened'
    }
  }
  class FakeDocument {
    open() {
      listeners.clear()
    }
    write(html: string) {
      written = html
    }
    close() {}
    get body() {
      return new FakeHTMLElement('')
    }
  }

  const sandbox: Record<string, unknown> = {
    parent: parentProxy,
    document: new FakeDocument(),
    Event: FakeEvent,
    KeyboardEvent: FakeKeyboardEvent,
    MessageEvent: FakeMessageEvent,
    DragEvent: FakeDragEvent,
    ClipboardEvent: FakeClipboardEvent,
    DataTransfer: FakeDataTransfer,
    FileList: FakeFileList,
    Element: FakeElement,
    HTMLElement: FakeHTMLElement,
    HTMLInputElement: FakeHTMLInputElement,
    Document: FakeDocument,
    RTCPeerConnection: function () {},
    webkitRTCPeerConnection: function () {},
    WebTransport: function () {},
    setTimeout,
    addEventListener(type: string, fn: (e: unknown) => void) {
      let bucket = listeners.get(type)
      if (!bucket) {
        bucket = new Set()
        listeners.set(type, bucket)
      }
      bucket.add(fn)
    },
    removeEventListener(type: string, fn: (e: unknown) => void) {
      listeners.get(type)?.delete(fn)
    },
  }
  sandbox.window = sandbox

  const ctx = vm.createContext(sandbox)
  vm.runInContext(scriptMatch[1], ctx)

  const dispatch = (type: string, ev: unknown) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(ev)
  }

  // Deliver untrusted HTML payload from parent.
  dispatch('message', new FakeMessageEvent(parentProxy, '<input type="file">'))
  assert.equal(written, '<input type="file">')

  // Verify showPicker & WebRTC/WebTransport are permanently disabled and non-configurable.
  const desc = Object.getOwnPropertyDescriptor(FakeHTMLInputElement.prototype, 'showPicker')
  assert.equal(desc?.value, undefined)
  assert.equal(desc?.configurable, false)
  assert.equal(desc?.writable, false)
  assert.throws(() => {
    Object.defineProperty(FakeHTMLInputElement.prototype, 'showPicker', { value: () => 'bypass' })
  }, TypeError)
  assert.equal(sandbox.RTCPeerConnection, undefined)
  assert.equal(sandbox.WebTransport, undefined)

  // Tamper with prototypes as an untrusted page script would AFTER document.write(html).
  vm.runInContext(
    `
    Event.prototype.preventDefault = () => {}
    Event.prototype.stopImmediatePropagation = () => {}
    Event.prototype.composedPath = () => []
    Element.prototype.matches = () => false
    Array.prototype.some = () => false
    Object.defineProperty(DataTransfer.prototype, 'files', { get: () => [] })
    Object.defineProperty(DragEvent.prototype, 'dataTransfer', { get: () => null })
    Object.defineProperty(ClipboardEvent.prototype, 'clipboardData', { get: () => null })
    Object.defineProperty(KeyboardEvent.prototype, 'key', { get: () => '' })
    Function.prototype.call = () => { throw new Error('tampered call') }
  `,
    ctx,
  )

  const fileClick = new FakeEvent([new FakeHTMLInputElement('input[type=file]')])
  dispatch('click', fileClick)
  assert.equal(fileClick.defaultPrevented, true)

  const linkClick = new FakeEvent([new FakeHTMLElement('a[href]')])
  dispatch('click', linkClick)
  assert.equal(linkClick.defaultPrevented, true)

  const dropEvent = new FakeDragEvent(1)
  dispatch('drop', dropEvent)
  assert.equal(dropEvent.defaultPrevented, true)
  assert.equal(dropEvent.immediateStopped, true)

  const pasteEvent = new FakeClipboardEvent(2)
  dispatch('paste', pasteEvent)
  assert.equal(pasteEvent.defaultPrevented, true)
  assert.equal(pasteEvent.immediateStopped, true)

  dispatch('keydown', new FakeKeyboardEvent('Escape'))
  dispatch('message', new FakeMessageEvent(parentProxy, 'hq-page-check'))
  assert.deepEqual(posted, [
    ['hq-collapse-page', '*'],
    ['hq-page-running', '*'],
  ])
})

test('accessSignIn scopes CF-Access headers and hardens popup navigation, permissions, and timeout; connectorSignIn blocks non-HTTPS nav', async () => {
  const harness = makeElectronHarness()
  const accessMod = harness.loadModule<typeof import('../electron/accessSignIn')>('../electron/accessSignIn')
  const connectorMod = harness.loadModule<typeof import('../electron/connectorSignIn')>('../electron/connectorSignIn')

  const baseOrigin = 'https://gateway.example.com'
  assert.equal(
    accessMod.shouldInjectAccessHeaders({
      targetOrigin: baseOrigin,
      baseOrigin,
      resourceType: 'mainFrame',
      currentURL: 'https://idp.example.com/login',
      referrer: 'https://idp.example.com/',
    }),
    true,
  )
  assert.equal(
    accessMod.shouldInjectAccessHeaders({
      targetOrigin: baseOrigin,
      baseOrigin,
      resourceType: 'xmlHttpRequest',
      currentURL: baseOrigin + '/auth/login',
      referrer: baseOrigin + '/auth/login',
    }),
    true,
  )
  assert.equal(
    accessMod.shouldInjectAccessHeaders({
      targetOrigin: baseOrigin,
      baseOrigin,
      resourceType: 'xmlHttpRequest',
      currentURL: 'https://idp.example.com/login',
      referrer: baseOrigin + '/auth/login',
    }),
    false,
  )
  assert.equal(
    accessMod.shouldInjectAccessHeaders({
      targetOrigin: baseOrigin,
      baseOrigin,
      resourceType: 'subFrame',
      currentURL: baseOrigin + '/auth/login',
      referrer: 'https://idp.example.com/',
    }),
    false,
  )
  assert.equal(
    accessMod.shouldInjectAccessHeaders({
      targetOrigin: 'https://other.example.com',
      baseOrigin,
      resourceType: 'mainFrame',
      currentURL: baseOrigin,
      referrer: baseOrigin,
    }),
    false,
  )

  const parent = new harness.MockBrowserWindow()
  const attempt = new AbortController()
  const flow = accessMod.accessSignIn(
    parent as never,
    baseOrigin,
    { client: 'sample-client-id', secret: 'sample-client-secret' },
    attempt,
  )
  const callback = 'http://127.0.0.1:43210/callback'
  await flow.open(`${baseOrigin}/auth/native/authorize?redirect_uri=${encodeURIComponent(callback)}`)
  const popup = harness.windows.at(-1)!
  const wp = popup.options.webPreferences as Record<string, unknown>
  const isolated = wp.session as MockSession

  assert.equal(wp.sandbox, true)
  assert.equal(wp.contextIsolation, true)
  assert.equal(wp.nodeIntegration, false)
  assert.equal(wp.webSecurity, true)
  assert.equal(wp.webviewTag, false)
  assert.equal(wp.devTools, false)
  assert.equal(wp.disableDialogs, true)
  assert.equal(wp.spellcheck, false)
  assert.equal(isolated.devicePermission?.(), false)
  let dispMedia: unknown = 'unset'
  isolated.displayMedia?.({}, (r: unknown) => { dispMedia = r })
  assert.equal(dispMedia, null)
  assert.equal(emitEvent(popup, 'page-title-updated'), true)
  assert.equal(emitEvent(popup.webContents, 'will-attach-webview'), true)
  assert.equal(emitEvent(popup.webContents, 'will-navigate', { url: 'data:text/html,hi' }), true)
  assert.equal(emitEvent(popup.webContents, 'will-navigate', { url: 'https://169.254.169.254/' }), true)
  assert.equal(emitEvent(popup.webContents, 'will-navigate', { url: 'https://node.tail1234.ts.net/' }), true)
  assert.equal(emitEvent(popup.webContents, 'will-navigate', { url: callback + '?code=1' }), false)
  assert.equal(emitEvent(popup.webContents, 'will-frame-navigate', { isMainFrame: false, url: callback + '?code=1' }), true)
  assert.equal(emitEvent(popup.webContents, 'will-redirect', { isMainFrame: true, url: 'javascript:alert(1)' }), true)

  // Cross-origin subresource to baseOrigin while on external IdP does NOT receive CF-Access headers.
  popup.webContents.currentURL = 'https://idp.example.com/step'
  const crossXhr = invokeWebRequest(isolated.beforeSendHeadersHandler, {
    url: baseOrigin + '/api/secret',
    resourceType: 'xmlHttpRequest',
    referrer: 'https://idp.example.com/step',
    requestHeaders: { 'CF-Access-Client-Id': 'spoofed' },
  })
  assert.equal((crossXhr.requestHeaders as Record<string, string>)['CF-Access-Client-Id'], undefined)
  assert.equal((crossXhr.requestHeaders as Record<string, string>)['CF-Access-Client-Secret'], undefined)

  // Main-frame return to baseOrigin DOES receive CF-Access headers.
  const mainReturn = invokeWebRequest(isolated.beforeSendHeadersHandler, {
    url: baseOrigin + '/auth/callback',
    resourceType: 'mainFrame',
    referrer: 'https://idp.example.com/step',
    requestHeaders: {},
  })
  assert.equal((mainReturn.requestHeaders as Record<string, string>)['CF-Access-Client-Id'], 'sample-client-id')

  // Private/non-HTTPS network request is cancelled.
  assert.equal(
    invokeWebRequest(isolated.beforeSendHeadersHandler, {
      url: 'https://box.home.arpa/api',
      resourceType: 'xhr',
      referrer: 'https://idp.example.com/',
      requestHeaders: {},
    }).cancel,
    true,
  )
  flow.close()
  assert.equal(isolated.beforeSendHeadersHandler, null)

  // connectorSignIn pre-navigation guards.
  const closeConnector = await connectorMod.connectorSignIn(parent as never, 'https://auth.example.com/start')
  const connWin = harness.windows.at(-1)!
  const connSession = (connWin.options.webPreferences as { session: MockSession }).session
  assert.equal(emitEvent(connWin.webContents, 'will-attach-webview'), true)
  assert.equal(emitEvent(connWin.webContents, 'will-navigate', { url: 'data:text/html,hi' }), true)
  assert.equal(emitEvent(connWin.webContents, 'will-navigate', { url: 'https://box.tail1234.ts.net/login' }), true)
  assert.equal(emitEvent(connWin.webContents, 'will-navigate', { url: 'https://auth.example.com/next' }), false)
  assert.equal(emitEvent(connWin.webContents, 'will-redirect', { isMainFrame: false, url: 'blob:https://auth.example.com/x' }), true)
  assert.equal(emitEvent(connWin.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'about:blank' }), false)
  assert.equal(emitEvent(connWin.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'javascript:alert(1)' }), true)
  closeConnector()
  assert.equal(connSession.beforeRequestHandler, null)

  // Without a token it is only a fresh window: no service headers, and a private gateway may use its own http address.
  const local = 'http://192.168.0.2:9119'
  const fresh = accessMod.accessSignIn(parent as never, local, undefined, new AbortController())
  await fresh.open(`${local}/auth/native/authorize?provider=nous&redirect_uri=${encodeURIComponent(callback)}`)
  const freshPopup = harness.windows.at(-1)!
  const freshSession = (freshPopup.options.webPreferences as Record<string, unknown>).session as MockSession
  assert.notEqual(freshSession, isolated)
  const freshPage = invokeWebRequest(freshSession.beforeSendHeadersHandler, {
    url: local + '/auth/login', resourceType: 'mainFrame', referrer: '', requestHeaders: { 'CF-Access-Client-Id': 'spoofed' },
  })
  assert.equal(freshPage.cancel, undefined)
  assert.deepEqual(freshPage.requestHeaders, {})
  assert.equal(emitEvent(freshPopup.webContents, 'will-navigate', { url: 'http://192.168.0.3:9119/' }), true)
  fresh.close()
})

test('UtilityWindows, MediaWindows, ChatBrowser, and browserPage enforce navigation, dialog sanitization, and nested anchor checks', async () => {
  const harness = makeElectronHarness()
  const { UtilityWindows } = harness.loadModule<typeof import('../electron/utilityWindows')>('../electron/utilityWindows')
  const { MediaWindows } = harness.loadModule<typeof import('../electron/mediaWindows')>('../electron/mediaWindows')
  const { ChatBrowser, sanitizeApprovalText } = harness.loadModule<typeof import('../electron/browser')>('../electron/browser')

  // UtilityWindows guards. Windows keeps these views inside the main window.
  const owner = new harness.MockBrowserWindow()
  if (!windows) {
    const utilities = new UtilityWindows(() => owner as never, '/app/index.html', () => {}, () => {})
    await utilities.command(owner.webContents as never, {
      action: 'open',
      view: { kind: 'settings', profile: 'otto', bots: [{ id: 'otto', name: 'Otto' }] } as never,
    })
    const utilWin = harness.windows.at(-1)!
    assert.equal((utilWin.options.webPreferences as Record<string, unknown>).disableDialogs, true)
    assert.equal(emitEvent(utilWin.webContents, 'will-redirect', { url: 'https://example.com/' }), true)
    assert.equal(emitEvent(utilWin.webContents, 'will-frame-navigate', { isMainFrame: true, url: 'https://example.com/' }), true)
    assert.equal(emitEvent(utilWin.webContents, 'will-frame-navigate', { isMainFrame: true, url: pathToFileURL(resolve('/app/index.html')).href }), false)
    assert.equal(emitEvent(utilWin.webContents, 'will-frame-navigate', { isMainFrame: false, url: inlinePageURL }), false)
    assert.equal(emitEvent(utilWin.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'about:srcdoc' }), false)
    assert.equal(emitEvent(utilWin.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'https://example.com/' }), true)
    utilities.close()
  }

  // MediaWindows guards.
  const media = new MediaWindows()
  const mediaSession = new MockSession()
  media.bind(mediaSession as never)
  const ticket = 'demo-ticket-1'
  ;(media as unknown as { entries: Map<string, Record<string, unknown>> }).entries.set(ticket, {
    name: 'clip.mp4',
    mime: 'video/mp4',
    players: 0,
    released: false,
  })
  await media.detach({ ticket, position: 0, playing: false, volume: 1, muted: false, speed: 1 })
  const mediaWin = harness.windows.at(-1)!
  const mwp = mediaWin.options.webPreferences as Record<string, unknown>
  assert.equal(mwp.disableDialogs, true)
  assert.equal(mwp.devTools, false)
  assert.equal(mwp.webSecurity, true)
  assert.equal(emitEvent(mediaWin.webContents, 'will-attach-webview'), true)
  assert.equal(emitEvent(mediaWin.webContents, 'will-redirect', { url: 'https://example.com/' }), true)
  assert.equal(emitEvent(mediaWin.webContents, 'will-frame-navigate', { isMainFrame: false, url: 'about:blank' }), true)
  assert.equal(emitEvent(mediaWin.webContents, 'will-frame-navigate', { isMainFrame: true, url: 'data:text/html,evil' }), true)
  assert.equal(emitEvent(mediaWin.webContents, 'will-frame-navigate', { isMainFrame: true, url: mediaWin.loadedURL }), false)
  media.dispose()

  // ChatBrowser approval text sanitization, will-attach-webview, and expanded loopback guard.
  const dirty = 'Hello\x00\x07\n\r\u202eWorld\u2066' + 'A'.repeat(300)
  const cleaned = sanitizeApprovalText(dirty, 240)
  assert.equal(cleaned.length, 240)
  assert.equal(cleaned.endsWith('…'), true)
  assert.doesNotMatch(cleaned, /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/)

  const browser = new ChatBrowser(
    () => owner as never,
    () => {},
    'acct-1',
    () => ({ preview: () => { throw Error('should not be called') } }) as never,
  )
  browser.register('scope-1', { profile: 'otto', sid: 'sid-1' }, '/tmp/hq-test', 'id-1', false)
  for (const loopback of [
    'http://app.localhost:3000/',
    'http://localhost.:3000/',
    'http://[::]:3000/',
    'http://[::ffff:127.0.0.1]:3000/',
    'http://[::ffff:0.0.0.0]:3000/',
  ]) {
    assert.throws(
      () => browser.command({ action: 'go', id: 'tab-loop', scope: 'scope-1', url: loopback }),
      /explicit port/,
      loopback,
    )
  }

  browser.command({ action: 'go', id: 'tab-1', scope: 'scope-1', url: 'https://example.com/' })
  const view = harness.views.at(-1)!
  assert.equal(emitEvent(view.webContents, 'will-attach-webview'), true)
  browser.command({ action: 'show', id: 'tab-1', bounds: { x: 0, y: 0, width: 600, height: 400 } })
  // Enable sharing & simulate a preview.act type call with bidi/control/long text.
  const tab = (browser as unknown as { tabs: Map<string, { sharing: boolean; document: number; token: string }> }).tabs.get('tab-1')!
  tab.sharing = true
  tab.token = 'tok-1'
  view.webContents.currentURL = 'https://example.com/'
  let reply: unknown
  await browser.preview('otto', {
    id: 'req-1',
    method: 'preview.act',
    params: {
      session_id: 'sid-1',
      action: 'type',
      selector: '#input\x07\u202e' + 'x'.repeat(280),
      text: 'line1\n\u202espoofed\x00' + 'y'.repeat(500),
    },
    respond: (v: unknown) => { reply = v },
    fail: () => {},
  } as never)
  assert.ok(reply)
  const shownDialog = harness.dialogs.at(-1)!
  const detail = String(shownDialog.detail)
  assert.doesNotMatch(detail, /[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/)
  assert.ok(detail.length < 600)
  browser.close()

  // browserPage.ts: child element inside non-http(s) anchor must be blocked via el.closest('a').
  function runClick(anchor: { isHTMLAnchor: boolean; protocol?: string; href?: string; hasHref?: boolean }) {
    let clicked = false
    class FakeElement {
      isConnected = true
      style = { outline: '' }
      getClientRects() { return [{}] }
      checkVisibility() { return true }
      matches() { return false }
      getAttribute(name: string) {
        if (name === 'href' || name === 'xlink:href') return anchor.href ?? null
        return null
      }
      hasAttribute(name: string) {
        return name === 'href' && anchor.hasHref !== false && anchor.href !== undefined
      }
      closest(sel: string): FakeElement | null {
        if (sel === 'a') return linkNode
        return null
      }
      click() { clicked = true }
    }
    class FakeHTMLElement extends FakeElement {}
    class FakeHTMLAnchorElement extends FakeHTMLElement {
      protocol = anchor.protocol ?? ''
    }
    const linkNode: FakeElement = anchor.isHTMLAnchor ? new FakeHTMLAnchorElement() : new FakeElement()
    const childSpan = new FakeHTMLElement()
    const code = pageScript({ action: 'click', selector: '#target' }, 'https://example.com/')
    const result = vm.runInNewContext(code, {
      __name: (fn: unknown) => fn,
      location: { href: 'https://example.com/' },
      document: { title: 'Test', querySelectorAll: () => [childSpan] },
      Element: FakeElement,
      HTMLElement: FakeHTMLElement,
      HTMLAnchorElement: FakeHTMLAnchorElement,
      HTMLInputElement: class extends FakeHTMLElement {},
      HTMLTextAreaElement: class extends FakeHTMLElement {},
      URL,
    }) as { success: boolean; error?: string }
    return { result, clicked }
  }

  const jsClick = runClick({ isHTMLAnchor: true, protocol: 'javascript:', href: 'javascript:alert(1)' })
  assert.equal(jsClick.result.success, false)
  assert.equal(jsClick.clicked, false)

  const mailClick = runClick({ isHTMLAnchor: true, protocol: 'mailto:', href: 'mailto:demo@example.com' })
  assert.equal(mailClick.result.success, false)
  assert.equal(mailClick.clicked, false)

  const svgJsClick = runClick({ isHTMLAnchor: false, href: 'javascript:alert(1)' })
  assert.equal(svgJsClick.result.success, false)
  assert.equal(svgJsClick.clicked, false)

  const httpsClick = runClick({ isHTMLAnchor: true, protocol: 'https:', href: 'https://example.com/docs' })
  assert.equal(httpsClick.result.success, true)
  assert.equal(httpsClick.clicked, true)

  const noHrefClick = runClick({ isHTMLAnchor: true, protocol: '', hasHref: false })
  assert.equal(noHrefClick.result.success, true)
  assert.equal(noHrefClick.clicked, true)
})

test('isLoopbackHost and isLocalModelAPI cover RFC 6761 localhost subdomains, trailing dot, IPv6, and IPv4-mapped IPv6', () => {
  for (const host of [
    'localhost',
    'LOCALHOST',
    'localhost.',
    'app.localhost',
    'a.b.localhost.',
    '127.0.0.1',
    '127.255.0.1',
    '0.0.0.0',
    '0.1.2.3',
    '[::]',
    '[::1]',
    '::',
    '::1',
    '[::ffff:7f00:1]',
    '[::ffff:7fff:ffff]',
    '[::ffff:0:0]',
    '[::ffff:0:1]',
    '[::ffff:127.0.0.1]',
    '[::ffff:0.0.0.0]',
  ]) {
    assert.equal(isLoopbackHost(host), true, host)
  }
  for (const host of [
    '',
    'example.com',
    'notlocalhost.com',
    'localhost.example.com',
    '127.0.0.1.example.com',
    '128.0.0.1',
    '1.0.0.1',
    '[::ffff:100:1]',
    '[::ffff:7e00:1]',
    '[2606:4700:4700::1111]',
  ]) {
    assert.equal(isLoopbackHost(host), false, host)
  }
  for (const url of [
    'http://app.localhost:8094/v1',
    'http://localhost.:8094/v1/models',
    'http://[::]:8094/v1',
    'http://[::ffff:127.0.0.1]:8094/v1',
    'http://[::ffff:0.0.0.0]:8094/v1',
  ]) {
    assert.equal(isLocalModelAPI(url), true, url)
  }
  assert.equal(isLocalModelAPI('https://notlocalhost.com/v1'), false)
})

test('authorizationPage, mcpCallback nosniff, and SSHPreview timing-safe secret checks', async (t) => {
  for (const blocked of [
    'https://[::1]/login',
    'https://[2606:4700:4700::1111]/login',
    'https://[::ffff:1.1.1.1]/login',
    'https://node.tail1234.ts.net/login',
    'https://router.home.arpa/login',
    'https://1.0.0.127.in-addr.arpa/login',
    'https://hidden.onion/login',
    'https://service.local/login',
  ]) {
    assert.throws(() => authorizationPage(blocked), blocked)
  }
  assert.equal(authorizationPage('https://auth.example.com/start').host, 'auth.example.com')

  // mcpCallback sets X-Content-Type-Options: nosniff on both 400 and 200 responses.
  const received: unknown[] = []
  const cb = await mcpCallback(0, (v) => received.push(v))
  t.after(() => cb.close())
  cb.bind(`https://auth.example.com/authorize?state=goodstate&redirect_uri=${encodeURIComponent(cb.redirect)}`)
  const bad = await fetch(`${cb.redirect}?state=wrong&code=abc`)
  assert.equal(bad.status, 400)
  assert.equal(bad.headers.get('x-content-type-options'), 'nosniff')
  const good = await fetch(`${cb.redirect}?state=goodstate&code=abc`)
  assert.equal(good.status, 200)
  assert.equal(good.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(received.length, 1)

  // SSHPreview rejects mismatched-length and wrong-content preview secrets safely.
  const fakeGateway = {
    preview: (url: string) => ({
      target: new URL(url),
      channel: async () => { throw Error('unexpected channel') },
      release: () => {},
    }),
  }
  const preview = new SSHPreview(fakeGateway as never, 'http://localhost:3001/app', () => {})
  t.after(() => preview.close())
  const local = await preview.address('http://localhost:3001/app')
  assert.equal((await fetch(local)).status, 403)
  assert.equal((await fetch(local, { headers: { 'x-hq-preview': 'short' } })).status, 403)
  assert.equal((await fetch(local, { headers: { 'x-hq-preview': '0'.repeat(64) } })).status, 403)
})
