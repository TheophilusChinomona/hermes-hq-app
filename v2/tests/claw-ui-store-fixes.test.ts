import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { configurationResults, preferenceResults } from '../src/settingsSearch'
import { renamePreferences } from '../src/shared/profileRename'
import { adopt, outgoing, startSync } from '../src/sync'
import { emptyThread } from '../src/shared/messages'
import { keyFor } from '../src/shared/identity'
import type { Bot, DesktopEvent, HostInfo } from '../src/shared/types'
import type { Preferences, State } from '../src/store'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = async (ticks = 6) => {
  for (let i = 0; i < ticks; i++) await Promise.resolve()
}

function setupGlobals() {
  const storage = new Map<string, string>()
  const listeners = new Map<string, Set<EventListener>>()
  const target = {
    addEventListener(type: string, fn: EventListener) {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn)
    },
    dispatchEvent(ev: Event) {
      for (const fn of listeners.get(ev.type) ?? []) fn(ev)
      return true
    },
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
    hidden: false,
    hasFocus: () => true,
    onLine: true,
    documentElement: { dataset: {}, style: {} },
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    document: target,
    window: target,
    hq: undefined,
  })
  Object.defineProperty(target, 'hq', { value: undefined, writable: true, configurable: true })
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
  return { storage, target: target as typeof target & { hq: unknown } }
}

const bot = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  description: '',
  section: 'Unassigned',
  pinned: false,
  hidden: false,
  model: 'demo-model',
  provider: 'demo',
  preview: '',
  lastActive: 0,
  shape: 'blob',
  color: '#1e86fc',
  ...extra,
})

const clawCatalogs = (overrides: Partial<NonNullable<HostInfo['clawCatalogs']>> = {}) => ({
  skills: false,
  skillSearch: false,
  skillTools: false,
  plugins: false,
  pluginBrowse: false,
  pluginPages: false,
  tools: [] as string[],
  themes: false,
  approvals: false,
  providers: false,
  agentFiles: false,
  memory: false,
  channels: false,
  mcp: false,
  usage: false,
  ...overrides,
})

const clawHost = (overrides: Partial<HostInfo> = {}): HostInfo =>
  ({
    platform: 'darwin',
    engine: 'openclaw',
    gatewayId: 'gw-demo',
    gatewayName: 'Demo OpenClaw',
    readOnly: false,
    attachmentLimitMB: 100,
    hardware: true,
    startupHardware: true,
    name: 'Example',
    machine: 'Demo',
    system: 'macOS',
    version: '2.0.0',
    zone: 'UTC',
    clawCatalogs: clawCatalogs(),
    ...overrides,
  }) as HostInfo

test('sync adopt preserves snippet favorite flag across mixed-case IDs', () => {
  const prefs = {
    synced: ['library'],
    snippets: [{ id: 'abc-def', title: 'Draft', text: 'Hello', updated: 1000, favorite: true }],
    wordFixes: [],
  } as unknown as Preferences
  const sent = outgoing(prefs)
  const reply = {
    library: {
      'hq.prompts.library': [{ id: 'ABC-DEF', title: 'Draft', text: 'Hello updated', updated: -978307190 }],
      'hq.voice.wordFixes': [],
    },
  }
  const changes = adopt(prefs, reply, sent)
  assert.equal(changes.snippets?.length, 1)
  assert.equal(changes.snippets?.[0].favorite, true)
})

test('startSync guards desktopModels adoption with applying = true using fake timers', async () => {
  setupGlobals()
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let modelCalls = 0
    let state = {
      status: 'online',
      bots: [bot('default', { primary: true })],
      host: { engine: undefined, readOnly: false, gatewayId: 'hermes-local' } as HostInfo,
      prefs: {
        synced: [],
        desktopModels: true,
        appearance: {},
        providerPrefs: {},
      } as unknown as Preferences,
      syncStatus: undefined,
    } as unknown as State
    const listeners = new Set<(s: State, prev: State) => void>()
    const setState = (patch: Partial<State>) => {
      const prev = state
      state = { ...state, ...patch }
      for (const fn of listeners) fn(state, prev)
    }
    const changePrefs = (patch: Partial<Preferences>) => {
      const prev = state
      state = { ...state, prefs: { ...state.prefs, ...patch } }
      for (const fn of listeners) fn(state, prev)
    }
    ;(globalThis.window as unknown as { hq: unknown }).hq = {
      call: async (name: string) => {
        if (name === 'desktopModels') {
          modelCalls++
          return { stars: ['demo/model-a'], folded: [], presets: {}, hidden: [] }
        }
        return { data: {}, at: Date.now() }
      },
    }
    const stop = startSync(
      () => state,
      setState,
      changePrefs,
      (fn) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    )
    try {
      mock.timers.tick(600)
      await flush(10)
      assert.equal(modelCalls, 1)
      assert.deepEqual(Object.values(state.prefs.appearance)[0], ['demo/model-a'])
      // Even after the 400ms immediate-retry window, no redundant sync fires.
      mock.timers.tick(1000)
      await flush(10)
      assert.equal(modelCalls, 1)
    } finally {
      stop()
    }
  } finally {
    mock.timers.reset()
  }
})

test('settingsSearch scopes OpenClaw launch aliases, notification categories, voice fallback, and tools catalog', () => {
  const prefs = { showSteps: true, notifications: true, appearance: {} } as Preferences
  const openClawNoName = clawHost({ gatewayName: undefined })
  for (const term of ['tasks', 'jobs', 'inbox']) {
    assert.equal(
      preferenceResults(term, prefs, openClawNoName).some((hit) => hit.name === 'Open at launch'),
      false,
      term,
    )
  }
  assert.equal(
    preferenceResults('sessions', prefs, openClawNoName).some((hit) => hit.name === 'Open at launch'),
    true,
  )
  assert.equal(
    preferenceResults('Gateway speech', prefs, openClawNoName).some((hit) => hit.name === 'Gateway speech'),
    false,
  )
  for (const label of ['Group messages', 'Computer activity', 'Task reminders', 'Job deliveries']) {
    assert.equal(
      preferenceResults(label, prefs, openClawNoName).some((hit) => hit.name === label),
      false,
      label,
    )
  }
  assert.equal(
    preferenceResults('Approval requests', prefs, openClawNoName).some((hit) => hit.name === 'Approval requests'),
    true,
  )
  assert.equal(
    configurationResults('Provider usage', clawHost({ clawCatalogs: clawCatalogs({ usage: false }) })).some(
      (hit) => hit.route.query === 'usage',
    ),
    true,
  )
  assert.equal(
    configurationResults('Session workspace', clawHost({ clawCatalogs: clawCatalogs({ tools: [] }) })).some(
      (hit) => hit.route.query === 'sessionWorkspace',
    ),
    false,
  )
  assert.equal(
    configurationResults('Session workspace', clawHost({ clawCatalogs: clawCatalogs({ tools: ['sessionWorkspace'] }) })).some(
      (hit) => hit.route.query === 'sessionWorkspace',
    ),
    true,
  )
})

test('profileRename migrates scoped sessionPrefs.colors keys only for matching gateway and engine prefixes', () => {
  const base = {
    last: 'otto',
    mainBots: { 'gw-1': 'otto' },
    appearance: {},
    pinned: [],
    rowOrder: [],
    muted: [],
    unread: [],
    muteUntil: {},
    seen: {},
    readMarks: {},
    inboxAlerts: {},
    botChats: {},
    voices: {},
    favorites: {},
    replyLinks: {},
    hiddenArtifacts: [],
    sessionPrefs: {
      colors: {
        'claw:gw-1:otto:agent:otto:main': 'teal',
        'hermes:gw-1:otto:chat-1': 'blue',
        'claw:gw-2:otto:agent:otto:main': 'red',
        'claw:gw-1:otto2:agent:otto2:main': 'purple',
        'legacy-bare': 'amber',
      },
    },
    quickBoard: { tiles: [] },
  } as unknown as Preferences
  const renamed = renamePreferences(base, 'otto', 'herald', 'gw-1')
  assert.deepEqual(renamed.sessionPrefs.colors, {
    'claw:gw-1:herald:agent:otto:main': 'teal',
    'hermes:gw-1:herald:chat-1': 'blue',
    'claw:gw-2:otto:agent:otto:main': 'red',
    'claw:gw-1:otto2:agent:otto2:main': 'purple',
    'legacy-bare': 'amber',
  })
  const local = renamePreferences(
    { ...base, sessionPrefs: { colors: { 'hermes:local:otto:s1': 'green', 'claw:gw-1:otto:s2': 'gray' } } },
    'otto',
    'ivy',
  )
  assert.deepEqual(local.sessionPrefs.colors, {
    'hermes:local:ivy:s1': 'green',
    'claw:gw-1:otto:s2': 'gray',
  })
})

test('store round 2 fixes: boot failure, revisioned host merge, terminal errors & awake, send boundary, sideRequest consume, poll reload, NO_AGENTS vs outage, draft guards', async () => {
  const { target } = setupGlobals()
  const store = await import('../src/store')
  const { openRail } = await import('../src/rail')

  const otto = bot('otto', { primary: true, lastActive: 5000, preview: 'Initial', session: 'agent:otto:main', pinned: true })
  const herald = bot('herald', { lastActive: 3000, pinned: true })
  const listeners = new Set<(ev: DesktopEvent) => void>()
  const emit = (ev: DesktopEvent) => {
    for (const fn of listeners) fn(ev)
  }
  const calls: { name: string; payload?: unknown }[] = []
  let rpcCalls = 0
  let hostImpl: () => Promise<HostInfo> = async () => clawHost({ clawCatalogs: clawCatalogs({ usage: false }) })
  let rosterImpl: () => Promise<Bot[]> = async () => [otto, herald]
  let previewImpl: (profile: string) => Promise<Partial<Bot>> = async () => ({ lastActive: 5000, preview: 'Initial', session: 'agent:otto:main' })
  let openImpl: (payload: { profile: string; sid?: string }) => Promise<unknown> = async (payload) => ({
    sid: payload.sid ?? 'agent:otto:main',
    rows: [],
    running: false,
    generation: 1,
    prompts: [],
    queued: [],
  })
  let sendImpl: (payload: unknown) => Promise<unknown> = async () => ({ sid: 'agent:otto:main', status: 'ok', run: 'r1' })
  let pickImpl: () => Promise<unknown[]> = async () => [{ id: 'f1', name: 'note.txt', mime: 'text/plain', bytes: 4 }]

  target.hq = {
    listen(fn: (ev: DesktopEvent) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async call(name: string, payload?: unknown) {
      calls.push({ name, payload })
      if (name === 'host') return hostImpl()
      if (name === 'roster') return rosterImpl()
      if (name === 'recentChats') return undefined
      if (name === 'recoveryList') return []
      if (name === 'gatewayTabs') return { id: 'tab-1', tabs: [] }
      if (name === 'gatewayPresence') return undefined
      if (name === 'preview') return previewImpl((payload as { profile: string }).profile)
      if (name === 'open') return openImpl(payload as { profile: string; sid?: string })
      if (name === 'pick') return pickImpl()
      if (name === 'send') return sendImpl(payload)
      if (name === 'edit') {
        const { profile, changes } = payload as { profile: string; changes: Record<string, unknown> }
        return { ...(profile === 'herald' ? herald : otto), ...changes }
      }
      throw Error('unexpected call: ' + name)
    },
    async rpc() {
      rpcCalls++
      throw Error('unexpected Hermes RPC')
    },
  }

  // M-49: workProfile() fallback on OpenClaw
  store.set({ host: clawHost(), bots: [], active: 'default', workspace: undefined, manage: false })
  assert.equal(store.workProfile(), 'main')
  store.set({ bots: [otto, herald], active: 'default' })
  assert.equal(store.workProfile(), 'otto')

  // M-46: openRail('usage') stays navigable on OpenClaw
  store.modal()
  openRail('usage')
  assert.equal(store.get().modal, 'agent')
  assert.deepEqual(store.get().agentRoute, { page: 'system', query: 'usage', commandDraft: undefined })
  store.modal()

  // M-51: editBot removes unpinned bots from prefs.pinned. A hidden Bot keeps its place for Undo and Unhide.
  store.pref({ pinned: ['otto', 'herald'] })
  await store.editBot('herald', { pinned: false })
  assert.deepEqual(store.get().prefs.pinned, ['otto'])
  await store.editBot('herald', { pinned: true })
  assert.deepEqual(store.get().prefs.pinned, ['otto', 'herald'])
  await store.editBot('herald', { hidden: true })
  assert.deepEqual(store.get().prefs.pinned, ['otto', 'herald'])

  // H-22: openSide captures stableGatewayScope (without readOnly) & consumeSideQuestion atomically clears question
  const key = keyFor('otto')
  store.set({
    host: clawHost({ readOnly: false }),
    gatewayTabs: { id: 'tab-1', tabs: [] } as unknown as State['gatewayTabs'],
    key,
    active: 'otto',
    bots: [otto, herald],
    status: 'online',
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main' } },
  })
  store.openSide(key, 'Quoted line', 'Explain this')
  const req1 = store.get().sideRequest!
  assert.equal(req1.scope, store.stableGatewayScope(store.get().host, 'tab-1'))
  // Flipping readOnly must NOT invalidate stable scope
  store.set({ host: clawHost({ readOnly: true }) })
  const consumed = store.consumeSideQuestion({ key, profile: 'otto', sid: 'agent:otto:main', scope: req1.scope })
  assert.deepEqual(consumed, { question: 'Explain this', selection: 'Quoted line' })
  // Second consume must return undefined (never replay)
  assert.equal(store.consumeSideQuestion({ key, profile: 'otto', sid: 'agent:otto:main', scope: req1.scope }), undefined)
  // Switching gatewayId must reject consume without clearing the original request question
  store.set({ host: clawHost({ readOnly: false }) })
  store.openSide(key, 'Another', 'Keep safe')
  const req2 = store.get().sideRequest!
  store.set({ host: clawHost({ gatewayId: 'gw-other' }) })
  assert.equal(store.consumeSideQuestion({ key, profile: 'otto', sid: 'agent:otto:main', scope: req2.scope }), undefined)
  assert.equal(store.get().sideRequest?.question, 'Keep safe')
  store.modal()

  // M-66: canEditDraft + setDraft + addFiles + addLink + chooseFiles (post-await flip) + restoreSend + update() draft-mutation guard
  const thread = {
    ...emptyThread('otto'),
    sid: 'agent:otto:main',
    draft: 'Keep me',
    quoted: { id: 'q1', role: 'user' as const, text: 'Original quote', time: 1 },
    links: ['https://example.com/keep'],
    files: [{ id: 'f0', name: 'keep.txt', mime: 'text/plain', bytes: 4 }],
  }
  store.set({ host: clawHost({ readOnly: true }), key, threads: { [key]: thread } })
  assert.equal(store.canEditDraft(store.get().host, thread), false)
  store.setDraft('Should not write', key)
  assert.equal(store.get().threads[key].draft, 'Keep me')
  assert.equal(store.addLink('https://example.com/a', key), false)
  assert.equal(store.get().threads[key].links?.length, 1)
  // update() must block draft mutations (Cancel reply, remove link, remove attachment) while allowing non-draft updates
  store.update(key, { quoted: undefined })
  store.update(key, (old) => ({ ...old, links: [] }))
  store.update(key, { files: [] })
  assert.equal(store.get().threads[key].quoted?.id, 'q1')
  assert.equal(store.get().threads[key].links?.length, 1)
  assert.equal(store.get().threads[key].files.length, 1)
  store.update(key, { loading: true })
  assert.equal(store.get().threads[key].loading, true)
  store.update(key, { loading: false })
  const beforePick = calls.length
  await store.addFiles([{ id: 'f1', name: 'note.txt', mime: 'text/plain', bytes: 4 }], key)
  await store.chooseFiles(false, key)
  assert.equal(store.get().threads[key].files.length, 1)
  assert.equal(calls.slice(beforePick).some((c) => c.name === 'pick'), false)
  assert.equal(store.restoreSend(key, { text: 'Retry draft' }), false)
  assert.equal(store.get().threads[key].draft, 'Keep me')
  // Post-await readOnly flip during chooseFiles
  store.set({ host: clawHost({ readOnly: false }), threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main' } } })
  const pendingPick = deferred<unknown[]>()
  pickImpl = () => pendingPick.promise
  const choosePromise = store.chooseFiles(false, key)
  await flush(4)
  store.receive({ kind: 'utilityAccess', readOnly: true } as DesktopEvent)
  pendingPick.resolve([{ id: 'f2', name: 'late.txt', mime: 'text/plain', bytes: 4 }])
  await choosePromise
  assert.equal(store.get().threads[key].files.length, 0)

  // M-66: send receipt bookkeeping must NOT be blocked when host flips readOnly while send is in flight
  const freshDraftKey = keyFor('otto', 'draft-ro')
  const pendingSend = deferred<{ sid: string; status: string; run: string }>()
  sendImpl = () => pendingSend.promise
  store.set({
    host: clawHost({ readOnly: false }),
    status: 'online',
    key: freshDraftKey,
    threads: {
      [freshDraftKey]: {
        ...emptyThread('otto'),
        modelOverride: { model: 'alt-model', provider: 'demo' },
        draft: 'Fresh message',
      },
    },
  })
  const freshSendPromise = store.send('Fresh message', false, undefined, freshDraftKey)
  await flush(4)
  assert.equal(store.get().threads[freshDraftKey]?.submitting, true)
  store.receive({ kind: 'utilityAccess', readOnly: true } as DesktopEvent)
  pendingSend.resolve({ sid: 'agent:otto:fresh', status: 'ok', run: 'r-ro' })
  await freshSendPromise
  const promotedKey = keyFor('otto', 'agent:otto:fresh')
  const promoted = store.get().threads[promotedKey]
  assert.equal(promoted?.sid, 'agent:otto:fresh')
  assert.equal(promoted?.submitting, false)
  assert.equal(promoted?.modelOverride, undefined)
  assert.equal(promoted?.rows.at(-1)?.delivery, undefined)
  // Non-fresh send receipt under readOnly also clears submitting and assigns sid
  const pendingMainSend = deferred<{ sid: string; status: string; run: string }>()
  sendImpl = () => pendingMainSend.promise
  store.set({
    host: clawHost({ readOnly: false }),
    key,
    threads: { [key]: { ...emptyThread('otto'), sid: undefined } },
  })
  const mainSendPromise = store.send('Main message', false, undefined, key)
  await flush(4)
  store.receive({ kind: 'utilityAccess', readOnly: true } as DesktopEvent)
  pendingMainSend.resolve({ sid: 'agent:otto:main-ro', status: 'ok', run: 'r-main-ro' })
  await mainSendPromise
  assert.equal(store.get().threads[key]?.sid, 'agent:otto:main-ro')
  assert.equal(store.get().threads[key]?.submitting, false)
  assert.equal(store.get().threads[key]?.rows.at(-1)?.delivery, undefined)
  sendImpl = async () => ({ sid: 'agent:otto:main', status: 'ok', run: 'r1' })

  // H-21 / M-45: send() validates actual outgoing payload (including retry lookup, not unrelated draft)
  store.set({
    host: clawHost({ readOnly: false }),
    status: 'online',
    key,
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main' } },
  })
  for (const blocked of ['/reset\n', '  /NEW', '/clear unexpected', '/MODEL opus']) {
    const before = calls.filter((c) => c.name === 'send').length
    await store.send(blocked, false, undefined, key)
    assert.equal(calls.filter((c) => c.name === 'send').length, before, blocked)
  }
  const beforeAllowed = calls.filter((c) => c.name === 'send').length
  await store.send('/Users/me/file.txt', false, undefined, key)
  assert.equal(calls.filter((c) => c.name === 'send').length, beforeAllowed + 1)

  // Seed a recovered /reset\n retry (via recoveryReview in loadChat) and verify send() blocks the recovered payload,
  // while a legitimate recovered retry succeeds even if the composer draft currently holds '/reset\n'.
  const prevCall = target.hq as { call: (name: string, payload?: unknown) => Promise<unknown>; listen: unknown; rpc: unknown }
  let reviewItems = [
    {
      time: 1000,
      payload: { id: 'retry-cmd', profile: 'otto', sid: 'agent:otto:main', text: '/reset\n', files: [] },
    },
    {
      time: 2000,
      payload: { id: 'retry-ok', profile: 'otto', sid: 'agent:otto:main', text: 'Hello otto', files: [] },
    },
  ]
  target.hq = {
    ...prevCall,
    async call(name: string, payload?: unknown) {
      if (name === 'recoveryReview') return { accepted: [], waiting: reviewItems }
      return prevCall.call(name, payload)
    },
  }
  store.set({
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main', rows: [], loading: false } },
  })
  await store.loadChat(key, true)
  const beforeBlockedRetry = calls.filter((c) => c.name === 'send').length
  await store.send(undefined, false, 'retry-cmd', key)
  assert.equal(calls.filter((c) => c.name === 'send').length, beforeBlockedRetry)
  store.setDraft('/reset\n', key)
  await store.send(undefined, false, 'retry-ok', key)
  assert.equal(calls.filter((c) => c.name === 'send').length, beforeBlockedRetry + 1)
  reviewItems = []
  target.hq = prevCall

  // M-63: shared navigationGeneration increments synchronously on view/bot/modal switches
  const navBefore = store.navigationGeneration()
  store.modal('search')
  assert.ok(store.navigationGeneration() > navBefore)
  const navAfterModal = store.navigationGeneration()
  store.set({ workspace: { page: 'tasks', profile: 'otto' } })
  assert.ok(store.navigationGeneration() > navAfterModal)
  store.set({ workspace: undefined, modal: undefined })

  // H-23 (boot fail + disposed Start A cannot overwrite Start B failed host state)
  calls.length = 0
  rpcCalls = 0
  const failingHost = deferred<HostInfo>()
  hostImpl = () => failingHost.promise
  store.set({ host: undefined, bots: [], status: 'connecting', error: undefined })
  const stopFail = store.start()
  try {
    failingHost.reject(new Error('Host IPC failed'))
    await flush(12)
    assert.equal(store.get().status, 'offline')
    assert.equal(store.get().error, 'Host IPC failed')
    assert.equal(calls.some((c) => c.name === 'roster'), false)
    assert.equal(rpcCalls, 0)

    // Explicit retry after host recovers retries host first
    const recoveredHost = deferred<HostInfo>()
    hostImpl = () => recoveredHost.promise
    const retryPromise = store.loadRoster('retry')
    await flush(4)
    assert.equal(calls.some((c) => c.name === 'roster'), false)
    recoveredHost.resolve(clawHost({ gatewayName: 'Recovered Claw' }))
    await retryPromise
    assert.equal(store.get().status, 'online')
    assert.equal(store.get().host?.gatewayName, 'Recovered Claw')
  } finally {
    stopFail?.()
  }

  // Disposed Start A's late roster resolution must NOT restore online or clear Start B's failed host error
  const startAHost = deferred<HostInfo>()
  const startARoster = deferred<Bot[]>()
  const startBHost = deferred<HostInfo>()
  let bootSeq = 0
  hostImpl = () => (++bootSeq === 1 ? startAHost.promise : bootSeq === 2 ? startBHost.promise : Promise.resolve(clawHost()))
  rosterImpl = () => startARoster.promise
  store.set({ host: undefined, bots: [], status: 'connecting', error: undefined })
  const stopA = store.start()
  startAHost.resolve(clawHost({ gatewayName: 'Start A' }))
  await flush(8)
  stopA?.()
  const stopB = store.start()
  startBHost.reject(new Error('Start B host failed'))
  await flush(10)
  assert.equal(store.get().status, 'offline')
  assert.equal(store.get().error, 'Start B host failed')
  startARoster.resolve([otto])
  await flush(12)
  assert.equal(store.get().status, 'offline')
  assert.equal(store.get().error, 'Start B host failed')
  stopB?.()
  rosterImpl = async () => [otto, herald]

  // Overlapping start() + stale initial host read + utility window revision-aware host read
  calls.length = 0
  const firstBootHost = deferred<HostInfo>()
  const secondBootHost = deferred<HostInfo>()
  const bootRoster = deferred<Bot[]>()
  let bootCall = 0
  hostImpl = () => (++bootCall === 1 ? firstBootHost.promise : bootCall === 2 ? secondBootHost.promise : Promise.resolve(clawHost()))
  rosterImpl = () => bootRoster.promise
  store.set({ host: undefined, bots: [], status: 'connecting', error: undefined })
  const stop1 = store.start()
  const stop2 = store.start()
  try {
    emit({ kind: 'gatewayRenamed', name: 'Live Rename' } as DesktopEvent)
    emit({ kind: 'attachmentLimit', mb: 42 } as DesktopEvent)
    // First (superseded) boot resolves with stale data — must be ignored
    firstBootHost.resolve(clawHost({ gatewayName: 'Superseded', attachmentLimitMB: 10 }))
    await flush(10)
    assert.equal(store.get().host, undefined)
    // Second boot resolves with stale fields — per-field event revisions must win!
    secondBootHost.resolve(clawHost({ gatewayName: 'Old Boot Name', attachmentLimitMB: 100 }))
    await flush(12)
    assert.equal(store.get().host?.gatewayName, 'Live Rename')
    assert.equal(store.get().host?.attachmentLimitMB, 42)
  } finally {
    stop1?.()
    stop2?.()
    rosterImpl = async () => [otto, herald]
    bootRoster.resolve([otto, herald])
    await flush(4)
  }

  // H-23 / L-26: utility window shares revision-aware host merge
  const utilityHost = deferred<HostInfo>()
  const utilBase = target.hq as { call: (name: string, payload?: unknown) => Promise<unknown>; listen: (fn: (ev: DesktopEvent) => void) => () => void; rpc: unknown }
  target.hq = {
    ...utilBase,
    utility: 'settings',
    async windowAction() {
      return { kind: 'settings', profile: 'otto', bots: [otto], route: { page: 'preferences', tab: 'General' } }
    },
    async call(name: string, payload?: unknown) {
      if (name === 'host') return utilityHost.promise
      return utilBase.call(name, payload)
    },
  }
  const { startUtility } = await import('../src/utilityWindows')
  const stopUtil = startUtility()
  try {
    await flush(4)
    emit({ kind: 'utilityAccess', readOnly: true } as DesktopEvent)
    emit({ kind: 'gatewayRenamed', name: 'Utility Live Name' } as DesktopEvent)
    emit({ kind: 'attachmentLimit', mb: 23 } as DesktopEvent)
    utilityHost.resolve(clawHost({ readOnly: false, gatewayName: 'Utility Stale', attachmentLimitMB: 99 }))
    await flush(10)
    assert.equal(store.get().host?.readOnly, true)
    assert.equal(store.get().host?.gatewayName, 'Utility Live Name')
    assert.equal(store.get().host?.attachmentLimitMB, 23)
  } finally {
    stopUtil()
    target.hq = utilBase
  }

  // L-26: stale poll host response must NOT revert readOnly/rename/attachmentLimit events
  const stalePollHost = deferred<HostInfo>()
  hostImpl = () => stalePollHost.promise
  store.set({ host: clawHost({ gatewayName: 'Stable', attachmentLimitMB: 50, readOnly: false }), bots: [otto], status: 'online' })
  const pollPromise = store.loadRoster('poll')
  await flush(4)
  store.receive({ kind: 'utilityAccess', readOnly: true } as DesktopEvent)
  store.receive({ kind: 'gatewayRenamed', name: 'After Event' } as DesktopEvent)
  store.receive({ kind: 'attachmentLimit', mb: 17 } as DesktopEvent)
  stalePollHost.resolve(clawHost({ gatewayName: 'Stale Poll', attachmentLimitMB: 99, readOnly: false }))
  await pollPromise
  assert.equal(store.get().host?.readOnly, true)
  assert.equal(store.get().host?.gatewayName, 'After Event')
  assert.equal(store.get().host?.attachmentLimitMB, 17)

  // M-50: poll detects active bot advancement from roster, from preview IPC, and switches cleanly to new main session (preserving draft when dirty)
  calls.length = 0
  hostImpl = async () => clawHost()
  store.set({
    host: clawHost(),
    bots: [otto],
    active: 'otto',
    key,
    status: 'online',
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main', rows: [], loading: false } },
  })
  rosterImpl = async () => [{ ...otto, lastActive: 9000, preview: 'Newer message' }]
  await store.loadRoster('poll')
  await flush(12)
  assert.equal(calls.some((c) => c.name === 'open'), true)

  calls.length = 0
  const unchanged = { ...otto, lastActive: 9000, preview: 'Newer message', sessionStamp: 'stamp-a' }
  store.set({
    bots: [unchanged],
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main', rows: [], loading: false } },
  })
  rosterImpl = async () => [unchanged]
  previewImpl = async () => ({ lastActive: 12000, preview: 'Preview advanced', session: 'agent:otto:main' })
  await store.loadRoster('poll')
  await flush(12)
  assert.equal(calls.some((c) => c.name === 'open'), true)

  // Session key changed while idle -> opens NEW main session key and commits both thread AND roster state
  calls.length = 0
  const movedBot = { ...unchanged, session: 'agent:otto:new', lastActive: 15000, preview: 'Moved' }
  rosterImpl = async () => [movedBot]
  store.set({
    bots: [unchanged],
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:main', rows: [], loading: false } },
  })
  await store.loadRoster('poll')
  await flush(12)
  const openMoved = calls.find((c) => c.name === 'open')
  assert.equal((openMoved?.payload as { sid?: string })?.sid, 'agent:otto:new')
  assert.equal(store.get().threads[key].sid, 'agent:otto:new')
  assert.equal(store.get().bots.find((b) => b.id === 'otto')?.session, 'agent:otto:new')

  // Session key changed while thread has unsent draft -> preserves draft and keeps new session in roster
  calls.length = 0
  const movedAgain = { ...movedBot, session: 'agent:otto:newer', lastActive: 19000, preview: 'Moved again' }
  rosterImpl = async () => [movedAgain]
  store.set({
    bots: [movedBot],
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:new', draft: 'Unsent note', rows: [], loading: false } },
  })
  await store.loadRoster('poll')
  await flush(12)
  assert.equal(calls.some((c) => c.name === 'open'), false)
  assert.equal(store.get().threads[key].draft, 'Unsent note')
  assert.equal(store.get().threads[key].sid, 'agent:otto:new')
  assert.equal(store.get().bots.find((b) => b.id === 'otto')?.session, 'agent:otto:newer')

  // M-50 race (c): clearing previously preserved draft opens newer main session on next poll even with unchanged roster metadata
  calls.length = 0
  store.setDraft('', key)
  await store.loadRoster('poll')
  await flush(12)
  const openAfterClear = calls.find((c) => c.name === 'open')
  assert.equal((openAfterClear?.payload as { sid?: string })?.sid, 'agent:otto:newer')
  assert.equal(store.get().threads[key].sid, 'agent:otto:newer')
  assert.equal(store.get().bots.find((b) => b.id === 'otto')?.session, 'agent:otto:newer')

  // M-50 race (a): draft typed while a quiet replacement open is pending must NOT move into the replacement session
  calls.length = 0
  const openMidDraft = deferred<unknown>()
  const botMidA = { ...movedAgain, session: 'agent:otto:a', lastActive: 20000, preview: 'At A' }
  const botMidB = { ...movedAgain, session: 'agent:otto:b', lastActive: 21000, preview: 'At B' }
  store.set({
    bots: [botMidA],
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:a', draft: '', rows: [], loading: false } },
  })
  rosterImpl = async () => [botMidB]
  openImpl = () => openMidDraft.promise
  await store.loadRoster('poll')
  await flush(4)
  assert.equal(calls.filter((c) => c.name === 'open').length, 1)
  store.setDraft('Typed mid-open', key)
  openMidDraft.resolve({
    sid: 'agent:otto:b',
    rows: [{ id: 'row:b-draft', role: 'assistant', text: 'B body', time: 21000 }],
    running: false,
    generation: 2,
    prompts: [],
    queued: [],
  })
  await flush(12)
  assert.equal(store.get().threads[key].sid, 'agent:otto:a')
  assert.equal(store.get().threads[key].draft, 'Typed mid-open')
  assert.equal(store.get().bots.find((b) => b.id === 'otto')?.session, 'agent:otto:b')

  // M-50 race (b): delayed B must NOT overwrite C even with sessionOverride; superseding C is queued and opened
  calls.length = 0
  const openB = deferred<unknown>()
  const openC = deferred<unknown>()
  const botRaceA = { ...botMidA, session: 'agent:otto:ra', lastActive: 30000, preview: 'RA' }
  const botRaceB = { ...botMidA, session: 'agent:otto:rb', lastActive: 31000, preview: 'RB' }
  const botRaceC = { ...botMidA, session: 'agent:otto:rc', lastActive: 32000, preview: 'RC' }
  openImpl = (payload) => (payload.sid === 'agent:otto:rb' ? openB.promise : payload.sid === 'agent:otto:rc' ? openC.promise : Promise.reject(Error('unexpected sid: ' + payload.sid)))
  store.set({
    bots: [botRaceA],
    threads: { [key]: { ...emptyThread('otto'), sid: 'agent:otto:ra', draft: '', rows: [], loading: false } },
  })
  rosterImpl = async () => [botRaceB]
  await store.loadRoster('poll')
  await flush(4)
  rosterImpl = async () => [botRaceC]
  await store.loadRoster('poll')
  await flush(4)
  // C must wait in reload queue rather than overlapping B
  assert.deepEqual(
    calls.filter((c) => c.name === 'open').map((c) => (c.payload as { sid?: string }).sid),
    ['agent:otto:rb'],
  )
  openB.resolve({
    sid: 'agent:otto:rb',
    rows: [{ id: 'row:rb', role: 'assistant', text: 'From B', time: 31000 }],
    running: false,
    generation: 2,
    prompts: [],
    queued: [],
  })
  await flush(12)
  // B must NOT overwrite C in thread or roster; C must now be requested
  assert.notEqual(store.get().threads[key].sid, 'agent:otto:rb')
  assert.equal(store.get().bots.find((b) => b.id === 'otto')?.session, 'agent:otto:rc')
  assert.deepEqual(
    calls.filter((c) => c.name === 'open').map((c) => (c.payload as { sid?: string }).sid),
    ['agent:otto:rb', 'agent:otto:rc'],
  )
  openC.resolve({
    sid: 'agent:otto:rc',
    rows: [{ id: 'row:rc', role: 'assistant', text: 'From C', time: 32000 }],
    running: false,
    generation: 3,
    prompts: [],
    queued: [],
  })
  await flush(12)
  assert.equal(store.get().threads[key].sid, 'agent:otto:rc')
  assert.equal(store.get().threads[key].rows.at(-1)?.text, 'From C')
  assert.equal(store.get().bots.find((b) => b.id === 'otto')?.session, 'agent:otto:rc')
  openImpl = async (payload) => ({
    sid: payload.sid ?? 'agent:otto:main',
    rows: [],
    running: false,
    generation: 1,
    prompts: [],
    queued: [],
  })

  // M-52: transient outage keeps modal open; production NO_AGENTS (with/without code), empty roster, and implicit-target modals close cleanly
  store.set({ bots: [otto, herald], active: 'herald', status: 'online' })
  store.modal('model') // implicit target === active ('herald')
  rosterImpl = async () => [otto]
  await store.loadRoster('poll')
  assert.equal(store.get().modal, undefined)

  store.set({ bots: [otto], active: 'otto', status: 'online' })
  store.modal('model', 'otto')
  rosterImpl = async () => {
    throw new Error('Connection lost.')
  }
  await store.loadRoster('refresh')
  assert.equal(store.get().status, 'offline')
  assert.equal(store.get().modal, 'model')

  rosterImpl = async () => {
    throw Object.assign(new Error('No Bots are available on this OpenClaw gateway. Check your account access.'), {
      code: 'NO_AGENTS',
      retryable: false,
    })
  }
  await store.loadRoster('refresh')
  assert.equal(store.get().modal, undefined)
  assert.equal(store.get().bots.length, 0)

  // Message-only NO_AGENTS (if IPC stripped custom code)
  store.set({ bots: [otto], active: 'otto', status: 'online' })
  store.modal('model', 'otto')
  rosterImpl = async () => {
    throw new Error('No Bots are available on this OpenClaw gateway. Check your account access.')
  }
  await store.loadRoster('refresh')
  assert.equal(store.get().modal, undefined)
  assert.equal(store.get().bots.length, 0)

  store.set({ bots: [otto], active: 'otto', status: 'online' })
  store.modal('sideChat', 'otto')
  rosterImpl = async () => []
  await store.loadRoster('refresh')
  assert.equal(store.get().modal, undefined)
  assert.equal(store.get().bots.length, 0)

  // Non-Mac session drawer ('otherChats') closes on NO_AGENTS
  store.set({ bots: [otto], active: 'otto', status: 'online' })
  store.modal('otherChats')
  rosterImpl = async () => {
    throw Object.assign(new Error('No Bots are available on this OpenClaw gateway. Check your account access.'), {
      code: 'NO_AGENTS',
      retryable: false,
      nonRetryable: true,
    })
  }
  await store.loadRoster('refresh')
  assert.equal(store.get().modal, undefined)
  assert.equal(store.get().bots.length, 0)

  // H-24: protocol incompatibility, retryable: false, nonRetryable: true, reconnectPaused surviving offline events, and awake respecting !windowHidden()
  rosterImpl = async () => [otto]
  const stopH24 = store.start()
  await flush(16)
  try {
    // Hidden window skips awake reconnect even for ordinary retryable errors
    calls.length = 0
    target.hidden = true
    store.set({ status: 'offline', error: 'Connection lost.', bots: [otto] })
    emit({ kind: 'awake' } as DesktopEvent)
    await flush(8)
    assert.equal(calls.some((c) => c.name === 'roster'), false)
    target.hidden = false

    for (const error of [
      'HQ needs an OpenClaw gateway that supports protocol 4.',
      'Review and approve this device (request abc123) in OpenClaw, then try again.',
      'OpenClaw is limiting requests. Wait a moment and try again.',
      'The OpenClaw certificate does not match the verified fingerprint. Check it with the gateway owner.',
      'Could not verify the OpenClaw certificate. Check the address and port.',
    ]) {
      calls.length = 0
      store.set({ status: 'offline', error, bots: [otto] })
      target.dispatchEvent(new Event('online'))
      emit({ kind: 'awake' } as DesktopEvent)
      await flush(8)
      assert.equal(calls.some((c) => c.name === 'roster'), false, error)
    }

    // Both retryable: false and nonRetryable: true set reconnectPaused, which survives subsequent offline events
    for (const flag of [{ retryable: false }, { nonRetryable: true }]) {
      rosterImpl = async () => {
        throw Object.assign(new Error('Temporary-sounding failure'), flag)
      }
      await store.loadRoster('retry')
      calls.length = 0
      emit({ kind: 'connection', profile: 'default', state: 'offline' } as DesktopEvent)
      assert.equal(store.get().error, 'Temporary-sounding failure')
      emit({ kind: 'awake' } as DesktopEvent)
      target.dispatchEvent(new Event('online'))
      await flush(8)
      assert.equal(calls.some((c) => c.name === 'roster'), false)
    }

    // Post-handshake UNAUTHORIZED (with flags and code-only) pauses reconnect across offline/awake/online until manual retry
    for (const err of [
      Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED', retryable: false, nonRetryable: true }),
      Object.assign(new Error('Session rejected'), { code: 'UNAUTHORIZED' }),
    ]) {
      rosterImpl = async () => {
        throw err
      }
      await store.loadRoster('retry')
      calls.length = 0
      emit({ kind: 'connection', profile: 'default', state: 'offline' } as DesktopEvent)
      assert.equal(store.get().status, 'offline')
      assert.equal(store.get().error, err.message)
      emit({ kind: 'awake' } as DesktopEvent)
      target.dispatchEvent(new Event('online'))
      await flush(8)
      assert.equal(calls.some((c) => c.name === 'roster'), false, err.message)
    }

    // Explicit manual retry clears reconnectPaused and recovers
    rosterImpl = async () => [otto]
    await store.loadRoster('retry')
    assert.equal(store.get().status, 'online')
  } finally {
    target.hidden = false
    stopH24?.()
  }
})
