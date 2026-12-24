import type { GatewayTabSnapshot } from './shared/gatewayTabs'
import {
  changeTabDestination,
  filterHistory,
  type TabDestinationChange,
  localDraftTabs,
  mergeDraftTabs,
  localTabKey,
  type TabBook,
  type WindowTab,
} from './shared/windowTabs'
import { botViewSort } from './shared/botView'
import { rosterPrefs, type RosterView } from './shared/rosterView'
import { get, pref, set, toast, useHQ, type Preferences } from './store'

type Edit = (book: TabBook) => TabBook

// Focusing another gateway is only a request to navigate. A dirty editor
// there may still decline it. Defer any dependent close until the destination
// publishes the committed visit, and invalidate it on a new selection.
let pendingClose: { id: string; key: string; close: () => void } | undefined
export function deferTabClose(close?: () => void) {
  pendingClose = close ? { id: crypto.randomUUID(), key: get().key, close } : undefined
  return pendingClose?.id
}

export function receiveGatewayTabs(snapshot: GatewayTabSnapshot) {
  const s = get()
  const old = s.gatewayTabs
  if (old && old.revision > snapshot.revision) return
  const owns = (t: WindowTab) => t.gateway === snapshot.id && localTabKey(t) === s.key
  // Closing a tab in a different gateway should not leave a selected chat
  // without a tab. Never dismiss an editor or interrupt a recording remotely.
  const removed = old?.enabled && snapshot.enabled && old.tabs.some(owns) && !snapshot.tabs.some(owns)
  const protectedDetail = (state: ReturnType<typeof get>) =>
    state.manage || state.recording || state.modal || state.gatewayOpen
  if (removed && protectedDetail(s)) {
    // A remote close may arrive during Bot Info, a dialog, or recording.
    // Honour it once the protected surface closes unless the user moved on.
    const unsubscribe = useHQ.subscribe((next) => {
      const cancel = !next.gatewayTabs?.enabled || next.key !== s.key || next.gatewayTabs.tabs.some(owns)
      if (!cancel && protectedDetail(next)) return
      unsubscribe()
      if (!cancel) set(emptyDetail)
    })
  }
  set({ gatewayTabs: snapshot, ...(removed && !protectedDetail(s) ? emptyDetail : {}) })
  receiveRosterView(snapshot)
  if (!pendingClose) return
  if (!snapshot.enabled || pendingClose.key !== s.key || s.recording || s.guardBotInfoClose || s.workEdit)
    pendingClose = undefined
  else if (pendingClose.id === snapshot.activationId) {
    const { close } = pendingClose
    pendingClose = undefined
    close()
  }
}

// While All Gateways is on, every window shows the Bots list with the same
// choices, so moving to another gateway never changes the filter or the order.
let sharingView = 0
export function shareRosterView(seed = false) {
  const { prefs, botKind, botActivity, gatewayTabs } = get()
  if (!gatewayTabs?.enabled || typeof window === 'undefined' || window.hq.utility) return
  // Spell out each default so a window with another choice follows it too.
  const view: RosterView = {
    botKind,
    botActivity,
    botSort: botViewSort(prefs.botSort, prefs.rowOrder),
    flatBots: !!prefs.flatBots,
    botVisibility: prefs.botVisibility ?? 'all',
    showHiddenBots: prefs.showHiddenBots !== false,
    pinnedLook: prefs.pinnedLook,
    chatsUnder: prefs.chatsUnder,
    gatewayOrder: prefs.gatewayOrder,
  }
  // An earlier reply must not undo a newer choice made while it was on its way.
  sharingView++
  void window.hq
    .call('gatewayTabs', { view, ...(seed ? { seed } : {}) })
    .finally(() => sharingView--)
    .then(receiveGatewayTabs)
    .catch(toast)
}

function receiveRosterView({ enabled, view, id, focusedId }: GatewayTabSnapshot) {
  if (!enabled || sharingView) return
  if (!view) {
    if (id === focusedId) shareRosterView(true)
    return
  }
  const { prefs, botKind, botActivity } = get()
  const next = { botKind: view.botKind ?? 'all', botActivity: view.botActivity ?? 'all' }
  if (next.botKind !== botKind || next.botActivity !== botActivity) set(next)
  const changed = rosterPrefs.filter(
    (key) => view[key] !== undefined && JSON.stringify(view[key]) !== JSON.stringify(prefs[key]))
  if (changed.length)
    pref(Object.fromEntries(changed.map((key) => [key, view[key]])) as Partial<Preferences>, false)
}

export function setRosterFilter(filter: Pick<RosterView, 'botKind' | 'botActivity'>) {
  set(filter)
  shareRosterView()
}

export const emptyDetail = {
  noChat: true,
  sessionPanel: undefined,
  sessionOrigin: undefined,
  manage: false,
  reply: undefined,
  browserOpen: false,
  find: false,
  floatInfo: false,
  sidebarOpen: false,
} as const

// Reapply the operation to the latest revision on conflict. Two windows may
// change the strip while a third is starting. Never overwrite a newer snapshot.
let updates = Promise.resolve()
export function editGatewayTabs(change: (book: TabBook, id: string) => TabBook, activationId?: string) {
  const owner = get().gatewayTabs
  if (!owner?.enabled) return
  updates = updates
    .then(async () => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const shared = get().gatewayTabs
        if (!shared?.enabled || owner.id !== shared.id) return
        const next = change(shared, shared.id)
        const tabs = next.tabs.filter((t) => !t.draftKey)
        const { history, index } = filterHistory(next, (entry) => !entry.draftKey)
        if (
          !activationId &&
          index === shared.index &&
          history === shared.history &&
          tabs.length === shared.tabs.length &&
          tabs.every((t, i) => t === shared.tabs[i])
        )
          return
        const result = await window.hq.call('gatewayTabs', {
          revision: shared.revision,
          activationId,
          tabs,
          history,
          index,
        })
        receiveGatewayTabs(result)
        if (!result.conflict) return
      }
      throw Error('Other gateways are still updating the tabs. Try again.')
    })
    .catch(toast)
  return updates
}

export function editWindowBook(change: Edit, activationId?: string) {
  const s = get()
  if (!s.gatewayTabs?.enabled) {
    const { tabs, history, index } = change({ tabs: s.windowTabs, ...s.windowHistory })
    set({ windowTabs: tabs, windowHistory: { history, index } })
    return
  }
  // Drafts live only in the owning renderer, even while the other tabs are shared.
  const drafts = s.windowTabs.filter((t) => t.draftKey)
  const edit = (book: TabBook) => change({ ...book, tabs: mergeDraftTabs(book.tabs, drafts) })
  const local = localDraftTabs(edit(s.gatewayTabs).tabs)
  if (local.length !== drafts.length || local.some((t, i) => t !== drafts[i]))
    set({ windowTabs: [...s.windowTabs.filter((t) => !t.draftKey), ...local] })
  return editGatewayTabs(edit, activationId)
}

function updateDestination(destination: TabDestinationChange) {
  const s = get()
  const { tabs, ...windowHistory } = changeTabDestination(
    { tabs: s.windowTabs, ...s.windowHistory },
    destination,
  )
  set({ windowTabs: tabs, windowHistory })
  if (!s.gatewayTabs) return
  updates = updates
    .then(async () => {
      receiveGatewayTabs(await window.hq.call('gatewayTabs', { destination }))
    })
    .catch(toast)
}

export function removeTabDestination(profile: string, sid?: string) {
  updateDestination({ profile, sid })
}

export function renameTabDestination(profile: string, rename: string) {
  updateDestination({ profile, rename })
}

export function visibleWindowTabs(local: WindowTab[], shared?: GatewayTabSnapshot) {
  return shared?.enabled
    ? mergeDraftTabs(
        shared.tabs,
        local.filter((t) => t.draftKey),
      )
    : local
}

export function remoteTab(tab: WindowTab, shared?: GatewayTabSnapshot) {
  return tab.gateway !== undefined && tab.gateway !== shared?.id
}

export function tabIsBusy(tab: WindowTab) {
  const s = get()
  if (remoteTab(tab, s.gatewayTabs)) return !!tab.busy
  const t = s.threads[localTabKey(tab)]
  return !!(
    t?.running ||
    t?.submitting ||
    t?.prompts.length ||
    t?.groupActions?.length ||
    s.recording === localTabKey(tab)
  )
}
