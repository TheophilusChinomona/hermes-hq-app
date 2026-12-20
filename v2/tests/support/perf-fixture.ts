import type { Page } from '@playwright/test'
import type { Fixture } from './fixture'

type Data = Record<string, any>

// Fictional stand-ins only (combined with the 11 profiles in fixture.ts => 24 profiles).
export const EXTRA_PROFILES = [
  ['otto', 'Otto', 'cloud', '#3b82f6', 'Work', 'Draft notes are ready to check.'],
  ['herald', 'Herald', 'pill', '#10b981', 'Work', 'Morning summary is posted.'],
  ['ivy', 'Ivy', 'hexagon', '#ec4899', 'Home', 'Watering reminder set for dusk.'],
  ['wren', 'Wren', 'square', '#f97316', 'Work', 'Three sketches are attached.'],
  ['juno', 'Juno', 'flower', '#8b5cf6', 'Work', 'The checklist is up to date.'],
  ['nova', 'Nova', 'drop', '#06b6d4', 'Home', 'Dinner plan saved for Saturday.'],
  ['bram', 'Bram', 'blob', '#84cc16', 'Work', 'Bench measurements match the sheet.'],
  ['pip', 'Pip', 'clover', '#14b8a6', 'Home', 'Library holds are ready tomorrow.'],
  ['luma', 'Luma', 'sun', '#eab308', 'Work', 'Lighting test frames exported.'],
  ['reed', 'Reed', 'heart', '#f43f5e', 'Unassigned', 'Open questions grouped by topic.'],
  ['cleo', 'Cleo', 'triangle', '#6366f1', 'Work', 'Archive index rebuilt cleanly.'],
  ['finn', 'Finn', 'pill', '#0ea5e9', 'Home', 'Bike tune-up moved to Sunday.'],
  ['tess', 'Tess', 'hexagon', '#a855f7', 'Unassigned', 'Reading notes trimmed to one page.'],
] as const

const BASE_STAMP = Math.floor(Date.now() / 1000) - 7200

export type ScaleSeedOptions = {
  profiles?: number
  sessions?: number
  projects?: number
  messagesPerSideChat?: number
}

export type ScaleSeedResult = {
  profileNames: string[]
  sessionIds: string[]
  projectIds: string[]
  projectNames: string[]
}

/**
 * Extend the base Fixture with fictional profiles, side chats, and projects
 * without changing default behavior in tests/support/fixture.ts.
 */
export function seedScaleFixture(
  server: Fixture,
  { profiles = 24, sessions = 540, projects = 220, messagesPerSideChat = 2 }: ScaleSeedOptions = {},
): ScaleSeedResult {
  const existing = new Set(server.profiles.map((p) => String(p.name)))
  let added = 0
  for (const [name, title, shape, color, sectionName, preview] of EXTRA_PROFILES) {
    if (server.profiles.length >= profiles) break
    if (existing.has(name)) continue
    server.profiles.push({
      name,
      path: '',
      provider: 'fixture',
      model: 'studio',
      ui_meta: {
        'hermes-bots': { title, color, shape, custom: true, pinned: false, sectionName },
        'hq-bot': { shape },
      },
      ui_meta_revisions: { 'hermes-bots': 1, 'hq-bot': 1 },
    })
    server.threads.set(name + '-main', [
      { role: 'assistant', text: preview, content: preview, row_id: 1, timestamp: BASE_STAMP + added },
    ])
    existing.add(name)
    added++
  }

  const profileNames = server.profiles.slice(0, profiles).map((p) => String(p.name))
  const sessionIds: string[] = [...server.threads.keys()]
  const targetSide = Math.max(0, sessions - sessionIds.length)
  const sessionsByProfile = new Map<string, string[]>()
  for (const name of profileNames) sessionsByProfile.set(name, [])

  for (let i = 0; i < targetSide; i++) {
    const profile = profileNames[i % profileNames.length]
    const sid = `${profile}-scale-${String(i + 1).padStart(4, '0')}`
    const title = `Studio brief ${String(i + 1).padStart(3, '0')} (${profile})`
    const preview = `Notes for ${profile} item ${i + 1}.`
    const rows = Array.from({ length: messagesPerSideChat }, (_, r) => ({
      role: r % 2 === 0 ? 'user' : 'assistant',
      text: r === messagesPerSideChat - 1 ? preview : `Draft prompt ${i + 1}`,
      content: r === messagesPerSideChat - 1 ? preview : `Draft prompt ${i + 1}`,
      row_id: r + 1,
      timestamp: BASE_STAMP + i * 2 + r,
    }))
    server.threads.set(sid, rows)
    server.titles.set(sid, title)
    server.sessionPreviews.set(sid, preview)
    sessionsByProfile.get(profile)!.push(sid)
    sessionIds.push(sid)
  }

  const projectIds: string[] = []
  const projectNames: string[] = []
  for (let i = 0; i < projects; i++) {
    const profile = profileNames[i % profileNames.length]
    const id = `proj-${String(i + 1).padStart(3, '0')}`
    const name = `Project ${String(i + 1).padStart(3, '0')} ${['Atlas', 'Paper', 'Light', 'Frame', 'Sound'][i % 5]}`
    const path = `/Studio/${profile}/${id}`
    const list = server.projectLists.get(profile) ?? []
    list.push({
      id,
      slug: id,
      name,
      primary_path: path,
      created_at: BASE_STAMP - i * 60,
    })
    server.projectLists.set(profile, list)

    const owned = sessionsByProfile.get(profile) ?? []
    const linked = owned.length ? [owned[i % owned.length]] : []
    server.projectRows.set(
      `${profile}/${id}`,
      linked.map((sid) => ({
        id: sid,
        title: server.titles.get(sid) ?? sid,
        preview: server.sessionPreviews.get(sid) ?? '',
        last_active: BASE_STAMP + i,
      })),
    )
    projectIds.push(id)
    projectNames.push(name)
  }

  return { profileNames, sessionIds, projectIds, projectNames }
}

export type NetworkProfileOptions = {
  rttMs?: number
  jitterMs?: number
  stalledProfiles?: string[]
  failingProfiles?: string[]
  stalledMethods?: string[]
  failingMethods?: string[]
}

export type NetworkStats = {
  totalCalls: number
  callsByProfile: Record<string, number>
  methodCounts: Record<string, number>
  wsUpgradesByProfile: Record<string, number>
  totalWsUpgrades: number
  firstResultAt: Record<string, number>
}

function deterministicJitter(key: string, jitterMs: number): number {
  if (jitterMs <= 0) return 0
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % (jitterMs + 1)
}

/**
 * Wrap Fixture.answer and track WebSocket upgrades with deterministic latency,
 * per-profile stalls (released in teardown), and per-profile failures.
 */
export function installNetworkProfile(server: Fixture, options: NetworkProfileOptions = {}) {
  const {
    rttMs = 30,
    jitterMs = 0,
    stalledProfiles = [],
    failingProfiles = [],
    stalledMethods = ['session.list', 'projects.list', 'projects.project_sessions'],
    failingMethods = ['session.list', 'projects.list', 'projects.project_sessions'],
  } = options
  const stalled = new Set(stalledProfiles)
  const failing = new Set(failingProfiles)
  const stalledSet = new Set(stalledMethods)
  const failingSet = new Set(failingMethods)
  const baseAnswer = server.answer.bind(server)

  const releases: Array<() => void> = []
  let epoch = Date.now()
  let callsByProfile = new Map<string, number>()
  let methodCounts = new Map<string, number>()
  let wsUpgradesByProfile = new Map<string, number>()
  let firstResultAt = new Map<string, number>()
  let totalCalls = 0
  let totalWsUpgrades = 0

  const onConnection = (_ws: unknown, req: { url?: string }) => {
    if (!req.url || req.url.startsWith('/api/display/ws') || req.url.startsWith('/api/plugins/')) return
    const profile = req.url.slice(1) || 'default'
    totalWsUpgrades++
    wsUpgradesByProfile.set(profile, (wsUpgradesByProfile.get(profile) ?? 0) + 1)
  }
  server.gateway.on('connection', onConnection)

  server.answer = (profile: string, method: string, params: Data) => {
    totalCalls++
    callsByProfile.set(profile, (callsByProfile.get(profile) ?? 0) + 1)
    methodCounts.set(method, (methodCounts.get(method) ?? 0) + 1)

    const waitMs = rttMs + deterministicJitter(`${profile}:${method}:${totalCalls}`, jitterMs)
    const shouldFail = failing.has(profile) && failingSet.has(method)
    const shouldStall = stalled.has(profile) && stalledSet.has(method)

    if (shouldStall) {
      return new Promise<unknown>((resolve, reject) => {
        releases.push(() => {
          if (shouldFail) return reject(new Error(`Fixture profile ${profile} unavailable`))
          try {
            const value = baseAnswer(profile, method, params)
            if (!firstResultAt.has(profile)) firstResultAt.set(profile, Date.now() - epoch)
            resolve(value)
          } catch (err) {
            reject(err)
          }
        })
      })
    }

    if (shouldFail) {
      return new Promise<unknown>((_, reject) => {
        setTimeout(() => reject(new Error(`Fixture profile ${profile} unavailable`)), waitMs)
      })
    }

    if (waitMs <= 0) {
      const value = baseAnswer(profile, method, params)
      if (!firstResultAt.has(profile)) firstResultAt.set(profile, Date.now() - epoch)
      return value
    }

    return new Promise<unknown>((resolve, reject) => {
      setTimeout(() => {
        try {
          const value = baseAnswer(profile, method, params)
          if (!firstResultAt.has(profile)) firstResultAt.set(profile, Date.now() - epoch)
          resolve(value)
        } catch (err) {
          reject(err)
        }
      }, waitMs)
    })
  }

  return {
    reset() {
      epoch = Date.now()
      callsByProfile = new Map()
      methodCounts = new Map()
      wsUpgradesByProfile = new Map()
      firstResultAt = new Map()
      totalCalls = 0
      totalWsUpgrades = 0
    },
    releaseAll() {
      while (releases.length) releases.shift()!()
    },
    restore() {
      while (releases.length) releases.shift()!()
      server.gateway.off('connection', onConnection)
      server.answer = baseAnswer
    },
    count(method: string, profile?: string) {
      if (!profile) return methodCounts.get(method) ?? 0
      return server.calls.filter((c) => c.method === method && c.profile === profile).length
    },
    stats(): NetworkStats {
      return {
        totalCalls,
        callsByProfile: Object.fromEntries(callsByProfile),
        methodCounts: Object.fromEntries(methodCounts),
        wsUpgradesByProfile: Object.fromEntries(wsUpgradesByProfile),
        totalWsUpgrades,
        firstResultAt: Object.fromEntries(firstResultAt),
      }
    },
  }
}

export type StorageJSONSnapshot = {
  getItem: number
  setItem: number
  settingsReads: number
  settingsWrites: number
  draftReads: number
  draftWrites: number
  sessionIndexReads: number
  sessionIndexWrites: number
  jsonParse: number
  jsonParseStacks: string[]
  readKeys: Record<string, number>
  writeKeys: Record<string, number>
}

/** Instrument localStorage getItem/setItem and JSON.parse in the renderer. */
export async function instrumentStorageAndJSON(page: Page) {
  await page.evaluate(() => {
    const origGet = Storage.prototype.getItem
    const origSet = Storage.prototype.setItem
    const origParse = JSON.parse
    const state = {
      getItem: 0,
      setItem: 0,
      settingsReads: 0,
      settingsWrites: 0,
      draftReads: 0,
      draftWrites: 0,
      sessionIndexReads: 0,
      sessionIndexWrites: 0,
      jsonParse: 0,
      jsonParseStacks: [] as string[],
      readKeys: Object.create(null) as Record<string, number>,
      writeKeys: Object.create(null) as Record<string, number>,
    }
    const reset = () => {
      const out = {
        ...state,
        jsonParseStacks: [...state.jsonParseStacks],
        readKeys: { ...state.readKeys },
        writeKeys: { ...state.writeKeys },
      }
      state.getItem = 0
      state.setItem = 0
      state.settingsReads = 0
      state.settingsWrites = 0
      state.draftReads = 0
      state.draftWrites = 0
      state.sessionIndexReads = 0
      state.sessionIndexWrites = 0
      state.jsonParse = 0
      state.jsonParseStacks = []
      state.readKeys = Object.create(null)
      state.writeKeys = Object.create(null)
      return out
    }
    Storage.prototype.getItem = function (key: string) {
      state.getItem++
      state.readKeys[key] = (state.readKeys[key] ?? 0) + 1
      if (key === 'hq.settings') state.settingsReads++
      else if (key.startsWith('hq.draft:')) state.draftReads++
      else if (key.startsWith('hq.session-index.')) state.sessionIndexReads++
      return origGet.call(this, key)
    }
    Storage.prototype.setItem = function (key: string, value: string) {
      state.setItem++
      state.writeKeys[key] = (state.writeKeys[key] ?? 0) + 1
      if (key === 'hq.settings') state.settingsWrites++
      else if (key.startsWith('hq.draft:')) state.draftWrites++
      else if (key.startsWith('hq.session-index.')) state.sessionIndexWrites++
      return origSet.call(this, key, value)
    }
    JSON.parse = function (text: string, reviver?: (this: any, key: string, value: any) => any) {
      state.jsonParse++
      if (state.jsonParseStacks.length < 5) {
        const stack = new Error().stack?.split('\n').slice(2, 6).map((l) => l.trim()).join(' <- ') ?? ''
        state.jsonParseStacks.push(stack)
      }
      return origParse.call(this, text, reviver)
    }
    Reflect.set(window, '__hqPerfSnapshot', reset)
    Reflect.set(window, '__hqPerfRestoreStorage', () => {
      Storage.prototype.getItem = origGet
      Storage.prototype.setItem = origSet
      JSON.parse = origParse
      Reflect.deleteProperty(window, '__hqPerfSnapshot')
      Reflect.deleteProperty(window, '__hqPerfRestoreStorage')
    })
  })
  return {
    snapshot: () => page.evaluate(() => Reflect.get(window, '__hqPerfSnapshot')() as StorageJSONSnapshot),
    restore: () => page.evaluate(() => Reflect.get(window, '__hqPerfRestoreStorage')?.()),
  }
}

export type MutationSummary = {
  total: number
  childList: number
  attributes: number
  characterData: number
  sampleTargets: string[]
}

/** Observe DOM mutations inside a container (e.g. #session-list) during active chat streaming. */
export async function instrumentDirectoryMutations(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const root = document.querySelector(sel)
    if (!root) throw new Error(`Missing container for mutation observer: ${sel}`)
    const summary = {
      total: 0,
      childList: 0,
      attributes: 0,
      characterData: 0,
      sampleTargets: [] as string[],
    }
    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        summary.total++
        if (rec.type === 'childList') summary.childList++
        else if (rec.type === 'attributes') summary.attributes++
        else if (rec.type === 'characterData') summary.characterData++
        if (summary.sampleTargets.length < 10) {
          const el = rec.target instanceof Element ? rec.target : rec.target.parentElement
          summary.sampleTargets.push(
            `${rec.type}:${el?.tagName ?? '?'}.${el?.className?.toString().slice(0, 40) ?? ''}${rec.attributeName ? `[${rec.attributeName}]` : ''}`,
          )
        }
      }
    })
    observer.observe(root, { childList: true, attributes: true, characterData: true, subtree: true })
    Reflect.set(window, '__hqDirMutations', () => {
      const out = { ...summary, sampleTargets: [...summary.sampleTargets] }
      summary.total = 0
      summary.childList = 0
      summary.attributes = 0
      summary.characterData = 0
      summary.sampleTargets = []
      return out
    })
    Reflect.set(window, '__hqDirMutationsDisconnect', () => {
      observer.disconnect()
      Reflect.deleteProperty(window, '__hqDirMutations')
      Reflect.deleteProperty(window, '__hqDirMutationsDisconnect')
    })
  }, selector)
  return {
    snapshot: () => page.evaluate(() => Reflect.get(window, '__hqDirMutations')() as MutationSummary),
    disconnect: () => page.evaluate(() => Reflect.get(window, '__hqDirMutationsDisconnect')?.()),
  }
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length * p) / 100) - 1)]
}

export type Deferred<T = void> = {
  promise: Promise<T>
  resolve: [T] extends [void] ? () => void : (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

/** Deterministic deferred promise helper for unit and E2E tests. */
export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value?: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res as (value?: T | PromiseLike<T>) => void
    reject = rej
  })
  return { promise, resolve: resolve as Deferred<T>['resolve'], reject }
}
