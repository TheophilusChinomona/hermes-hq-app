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
import { get, set, toast, useHQ } from './store'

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
  if (!pendingClose) return
  if (!snapshot.enabled || pendingClose.key !== s.key || s.recording || s.guardBotInfoClose || s.workEdit)
    pendingClose = undefined
  else if (pendingClose.id === snapshot.activationId) {
    const { close } = pendingClose
    pendingClose = undefined
    close()
  }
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
