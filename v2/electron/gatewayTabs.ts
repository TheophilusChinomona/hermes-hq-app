import type {
  GatewaySelection,
  GatewayTabRequest,
  GatewayTabRoute,
  GatewayTabSnapshot,
  GatewayTabState,
} from '../src/shared/gatewayTabs'
import { gatewayTabLabel } from '../src/shared/gatewayTabs'
import type { RemoteGatewayState } from '../src/shared/types'
import {
  changeTabDestination,
  filterHistory,
  groupWindowTabs,
  windowTabKey,
  type WindowTab,
} from '../src/shared/windowTabs'
import { readRosterView, rosterFilters, type RosterView } from '../src/shared/rosterView'
import { SealedFile, type VaultCipher } from './continuity'

type Saved = Pick<GatewayTabSnapshot, 'enabled' | 'tabs' | 'view'>
const invalid = 'Choose an available gateway tab.'
const omitActivity = (key: string, value: unknown) => (key === 'busy' || key === 'unread' ? undefined : value)
const validId = (value: unknown): value is string =>
  typeof value === 'string' && !!value && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value)
function route(input: GatewayTabRoute, ids: Set<string>) {
  if (
    !ids.has(input?.gateway) ||
    ('draftKey' in input && input.draftKey !== undefined) ||
    !validId(input.profile) ||
    (input.sid !== undefined && !validId(input.sid)) ||
    (input.page !== undefined && (input.sid !== undefined || !validTabPage(input.page)))
  )
    throw Error(invalid)
  const { gateway, profile, sid, page } = input
  return { gateway, profile, sid, page, title: gatewayTabLabel(input.title) }
}

// Keep the main-process allowlist exhaustive without importing React or the
// renderer's icons into Electron.
const pages: Record<NonNullable<GatewayTabRoute['page']>, true> = {
  sessions: true,
  board: true,
  jobs: true,
  files: true,
  tasks: true,
  tiles: true,
  projects: true,
  activity: true,
  inbox: true,
  memory: true,
  terminal: true,
  'quick-actions': true,
}
const validTabPage = (value: unknown) => typeof value === 'string' && Object.hasOwn(pages, value)

// Never forward arbitrary renderer objects. The shared strip has navigation
// metadata only. A draft tab stays entirely in its original window.
function strip(input: WindowTab[], ids: Set<string>, live: boolean) {
  if (!Array.isArray(input) || input.length > 4096) throw Error(invalid)
  const tabs = new Map<string, WindowTab>()
  for (const tab of input) {
    if (tab?.draftKey !== undefined) continue
    if (!tab) throw Error(invalid)
    const { gateway, profile, sid, title, pinned, used, busy, unread } = tab
    if (
      gateway === undefined ||
      !ids.has(gateway) ||
      !validId(profile) ||
      (sid !== undefined && !validId(sid))
    )
      throw Error(invalid)
    tabs.set(windowTabKey({ gateway, profile, sid }), {
      gateway,
      profile,
      sid,
      title: gatewayTabLabel(title),
      ...(pinned === true ? { pinned: true } : {}),
      ...(used !== undefined && Number.isSafeInteger(used) && used >= 0 ? { used } : {}),
      ...(live && busy === true ? { busy: true } : {}),
      ...(live && unread === true ? { unread: true } : {}),
    })
  }
  return groupWindowTabs([...tabs.values()])
}

/** One main-process owner serializes changes from the isolated gateway windows.
 * The encrypted disk copy contains neither navigation history nor work state. */
export class GatewayTabs {
  private readonly file: SealedFile<Saved>
  private gateways: GatewayTabSnapshot['gateways'] = []
  private ids = new Set<string>()
  private state: GatewayTabState = { tabs: [], history: [], index: -1 }
  private enabled = false
  private view?: RosterView
  private focusedId?: string
  private revision = 0

  constructor(
    root: string,
    cipher: VaultCipher,
    private list: () => RemoteGatewayState,
    private publish: (snapshot: GatewayTabSnapshot) => void,
  ) {
    this.file = new SealedFile(root, cipher, 'gateway-tabs')
  }

  private load() {
    if (this.revision) return
    const saved = this.file.read()
    this.updateDirectory()
    if (saved) {
      this.enabled = saved.enabled === true && this.ids.size > 1
      this.state.tabs = strip(
        saved.tabs.filter((t) => t.gateway !== undefined && this.ids.has(t.gateway)),
        this.ids,
        false,
      )
      if (saved.view) this.view = readRosterView(saved.view, this.ids)
    }
    this.revision++
  }

  private updateDirectory() {
    this.gateways = [
      { id: '', name: 'Local Hermes' },
      ...this.list()
        .gateways
        .map(({ id, name }) => ({ id, name })),
    ]
    // Saved labels need not be unique. Keep the suffix stable when a sign-in
    // changes the directory order, without exposing account IDs or origins.
    const labels = new Set<string>()
    for (const gateway of [...this.gateways].sort((a, b) => a.id.localeCompare(b.id))) {
      const name = gateway.name
      let suffix = 2
      while (labels.has(gateway.name.toLowerCase())) gateway.name = name + ' (' + suffix++ + ')'
      labels.add(gateway.name.toLowerCase())
    }
    this.ids = new Set(this.gateways.map((g) => g.id))
  }

  private snapshot(id: string): GatewayTabSnapshot {
    return {
      id,
      gateways: this.gateways,
      focusedId: this.focusedId !== undefined && this.ids.has(this.focusedId) ? this.focusedId : undefined,
      available: this.ids.size > 1,
      enabled: this.enabled,
      revision: this.revision,
      ...(this.enabled && this.view ? { view: this.view } : {}),
      ...(this.enabled ? this.state : { tabs: [], history: [], index: -1 }),
    }
  }

  private broadcast(except?: string, activationId?: string) {
    for (const id of this.ids) {
      if (id === except) continue
      const snapshot = this.snapshot(id)
      if (activationId) snapshot.activationId = activationId
      this.publish(snapshot)
    }
  }

  private save(enabled: boolean, tabs: WindowTab[]) {
    const view = this.view && { ...this.view }
    if (view) for (const key of rosterFilters) delete view[key]
    this.file.save({ enabled, tabs: strip(tabs, this.ids, false), ...(view ? { view } : {}) })
  }

  sharing(id: string) {
    return this.enabled && this.ids.has(id)
  }

  checkSelection(source: string, target: string, selection: GatewaySelection) {
    if (!this.sharing(source)) throw Error(invalid)
    const { historyIndex, profile, sid, page, activationId } = selection
    if (activationId !== undefined && !validId(activationId)) throw Error(invalid)
    route({ gateway: target, profile, sid, page }, this.ids)
    if (historyIndex === undefined) return
    const entry = this.state.history[historyIndex]
    if (
      !Number.isInteger(historyIndex) ||
      !entry ||
      entry.gateway !== target ||
      entry.profile !== profile ||
      entry.sid !== sid ||
      entry.page !== page
    )
      throw Error('That tab history has changed. Try again.')
  }

  request(id: string, request: GatewayTabRequest): GatewayTabSnapshot {
    this.load()
    if (!this.ids.has(id)) throw Error(invalid)
    if ('enabled' in request) {
      if (typeof request.enabled !== 'boolean' || (request.enabled && this.ids.size < 2)) throw Error(invalid)
      if (request.enabled !== this.enabled) {
        const tabs = strip(this.state.tabs, this.ids, false)
        this.save(request.enabled, tabs)
        this.enabled = request.enabled
        this.state = { tabs, history: [], index: -1 }
        this.revision++
        this.broadcast()
      }
    } else if ('view' in request) {
      if (!this.enabled || (request.seed && this.view)) return this.snapshot(id)
      const view = readRosterView(request.view, this.ids)
      if (JSON.stringify(view) !== JSON.stringify(this.view)) {
        const previous = this.view
        this.view = view
        try {
          this.save(true, this.state.tabs)
        } catch (error) {
          this.view = previous
          throw error
        }
        this.revision++
        this.broadcast(id)
      }
    } else if ('destination' in request) {
      const change = request.destination
      if (
        !validId(change?.profile) ||
        (change.sid !== undefined && !validId(change.sid)) ||
        (change.rename !== undefined &&
          (!validId(change.rename) || change.rename === change.profile || change.sid !== undefined))
      )
        throw Error(invalid)
      // Only the owning gateway can retire a saved destination. Never expose
      // the contents of a disabled strip in its response or broadcast.
      const next = changeTabDestination(this.state, change, id)
      if (next !== this.state) {
        this.save(this.enabled, next.tabs)
        this.state = next
        this.revision++
        this.broadcast(id)
      }
    } else if ('revision' in request) {
      if (!this.enabled || request.revision !== this.revision) return { ...this.snapshot(id), conflict: true }
      const { index, history, activationId } = request
      if (activationId !== undefined && !validId(activationId)) throw Error(invalid)
      if (
        !Array.isArray(history) ||
        history.length > 40 ||
        !Number.isInteger(index) ||
        index < (history.length ? 0 : -1) ||
        index >= history.length
      )
        throw Error(invalid)
      const tabs = strip(request.tabs, this.ids, true)
      const nextHistory = history.map((entry) => route(entry, this.ids))
      if (JSON.stringify(tabs, omitActivity) !== JSON.stringify(this.state.tabs, omitActivity))
        this.save(true, tabs)
      this.state = { tabs, history: nextHistory, index }
      this.revision++
      this.broadcast(id, activationId)
    }
    return this.snapshot(id)
  }

  focus(id: string) {
    if (this.focusedId === id) return
    this.focusedId = id
    if (this.enabled) this.broadcast()
  }

  closed(id: string) {
    if (!this.enabled || !this.state.tabs.some((t) => t.gateway === id && t.busy)) return
    this.state.tabs = this.state.tabs.map((t) => (t.gateway === id ? { ...t, busy: undefined } : t))
    this.revision++
    this.broadcast()
  }

  accountsChanged() {
    if (!this.revision) return
    this.updateDirectory()
    if (this.view) this.view = readRosterView(this.view, this.ids)
    const { tabs } = this.state
    const keptTabs = tabs.filter((t) => t.gateway !== undefined && this.ids.has(t.gateway))
    const enabled = this.enabled && this.ids.size > 1
    this.state = {
      tabs: keptTabs,
      ...filterHistory(
        { history: this.state.history, index: this.state.index },
        (entry) => enabled && this.ids.has(entry.gateway),
      ),
    }
    const changed = keptTabs.length !== tabs.length || this.enabled !== enabled
    this.enabled = enabled
    this.revision++
    this.broadcast()
    // The account was already removed. A locked Keychain must never bring it
    // back into an open strip. Loading rechecks each saved id against the vault.
    if (changed) {
      try {
        this.save(enabled, keptTabs)
      } catch {
        /* Keep remaining gateways' encrypted pins intact. */
      }
    }
  }
}
