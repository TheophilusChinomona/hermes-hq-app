import { returnToSearch, useSearchBack } from '../searchReturn'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { gatewayTabLabel } from '../shared/gatewayTabs'
import { keyFor } from '../shared/identity'
import { canOpenWork } from '../shared/availability'
import { lockedSession } from '../sessionChanges'
import {
  localTabKey,
  rememberWindowTab,
  sessionTab,
  trimWindowTabs,
  visit,
  windowTabKey,
  windowTabLimit,
  type WindowRoute,
  type WindowTab,
} from '../shared/windowTabs'
import {
  focusConversation,
  get,
  guardBotInfo,
  guardWorkspace,
  hasUnread,
  navigate,
  requestCloseBotInfo,
  selectBot,
  set,
  startDraft,
  toast,
  useHQ,
} from '../store'
import { deferTabClose, editWindowBook, remoteTab, tabIsBusy } from '../windowTabSync'

function available(route: WindowRoute) {
  const s = get()
  if (s.gatewayTabs?.enabled && route.gateway !== s.gatewayTabs.id)
    return s.gatewayTabs.gateways.some((g) => g.id === route.gateway)
  const bot = s.bots.find((b) => b.id === route.profile)
  if (!bot || bot.hidden) return false
  if (route.page) return canOpenWork(s.host, route.page)
  const thread = s.threads[localTabKey(route)]
  if (route.draftKey) return !!thread
  return !thread?.archived && !(route.sid && lockedSession(route.profile, route.sid))
}

// Run the requested change only after the user has accepted every pending edit.
// In particular, cancellation cannot move the history cursor or close tabs.
export function leaveDetail(action: () => void) {
  if (get().recording) return toast('Finish recording before switching chats.')
  guardWorkspace(() => void guardBotInfo(action))
}

export function activate(
  tab: WindowTab & { page?: WindowRoute['page'] },
  after?: () => void,
  historyIndex?: number,
) {
  leaveDetail(() => {
    const s = get()
    const shared = s.gatewayTabs?.enabled ? s.gatewayTabs : undefined
    const route = { ...tab, gateway: tab.gateway ?? shared?.id ?? '' }
    if (!available(route)) return toast('This conversation is unavailable.')
    if (remoteTab(tab, shared)) {
      void window.hq
        .call('gatewayUse', {
          id: route.gateway,
          profile: tab.profile,
          sid: tab.sid,
          page: tab.page,
          historyIndex,
          activationId: deferTabClose(after),
        })
        .catch(toast)
      return
    }
    deferTabClose()
    const key = localTabKey(tab)
    if (historyIndex !== undefined) set({ windowJump: { ...route, historyIndex } })
    if (tab.page) navigate(tab.page, tab.profile)
    else if (s.key === key && !s.noChat) {
      if (s.workspace || s.sidebarOpen) navigate('chat')
      else if (s.manage) requestCloseBotInfo()
      else focusConversation()
    } else if (tab.draftKey) startDraft(tab.profile, '', s.threads[key].draftProject)
    else void selectBot(tab.profile, tab.sid)
    if (get().key === key && !get().noChat && !get().workspace) after?.()
  })
}

// Observe committed destinations, including those opened by search, native menu
// commands and notifications. Repaints and title changes are not new visits.
export function useWindowNavigation(bar: RefObject<HTMLDivElement | null>) {
  const searchBack = useSearchBack()
  const key = useHQ((s) => s.key)
  const requested = useHQ((s) => s.threads[s.key]?.requested)
  const threadProfile = useHQ((s) => s.threads[s.key]?.profile)
  // An OpenClaw page has no entry of its own in the shared history. Back returns to the chat under it.
  const claw = useHQ((s) => s.workspace?.page === 'openclaw')
  const page = useHQ((s) => (s.workspace?.page === 'openclaw' ? undefined : s.workspace?.page))
  const profile = useHQ((s) => s.workspace?.profile ?? s.active)
  const empty = useHQ((s) => s.noChat)
  const local = useHQ((s) => s.windowHistory)
  const snapshot = useHQ((s) => s.gatewayTabs)
  const jump = useHQ((s) => s.windowJump)
  const shared = snapshot?.enabled ? snapshot : undefined
  const { history, index } = shared ?? local
  const draftKey = !requested && threadProfile && key !== keyFor(threadProfile) ? key : undefined
  const last = useRef<string>('')

  useLayoutEffect(() => {
    const signature = JSON.stringify([shared?.id, page, profile, page ? null : empty ? null : key])
    if (last.current === signature && !jump) return
    const first = !last.current
    last.current = signature
    if (jump) set({ windowJump: undefined })
    if (!page && empty) return
    const route: WindowRoute = {
      gateway: shared?.id ?? '',
      profile,
      ...(page ? { page } : { sid: requested, draftKey }),
    }
    const thread = get().threads[key]
    const bot = get().bots.find((b) => b.id === profile)
    const tab: WindowTab = {
      profile,
      sid: requested,
      draftKey,
      gateway: draftKey ? undefined : shared?.id,
      title: requested || draftKey ? thread?.title : bot?.name,
      used: Date.now(),
    }
    const id = windowTabKey(tab)
    // Use the available viewport, not the intrinsic width of a short list.
    const availableWidth =
      window.innerWidth - (bar.current?.querySelector('.window-tabs')?.getBoundingClientRect().left ?? 0) - 80
    const cap = windowTabLimit(availableWidth)
    const recordHistory =
      !shared ||
      ((!draftKey || !!page) && (shared.focusedId === undefined || shared.focusedId === shared.id || !!jump))
    void editWindowBook((book) => {
      const history = recordHistory ? visit(book, route, jump?.historyIndex) : book
      if (page) return { ...history, tabs: book.tabs }
      const opened = !book.tabs.some((t) => windowTabKey(t) === id)
      const tabs = rememberWindowTab(book.tabs, tab)
      return { ...history, tabs: first || opened ? trimWindowTabs(tabs, cap, id, tabIsBusy) : tabs }
    }, jump?.activationId)
  }, [key, requested, page, profile, empty, shared?.id, jump])

  function target(step: number) {
    // An unsent draft has no entry in the shared cross-account history.
    let i = index + (step === -1 && !page && (empty || (shared && draftKey)) ? 0 : step)
    while (history[i] && !available(history[i])) i += step
    const route = history[i]
    if (!route) return
    return () => activate(shared ? route : { ...route, gateway: undefined }, undefined, i)
  }
  return {
    back: searchBack ? () => {
      if (!get().modal && (!page || window.dispatchEvent(new Event('hq-back', { cancelable: true })))) returnToSearch()
    } : claw ? () => {
      if (window.dispatchEvent(new Event('hq-back', { cancelable: true }))) navigate('chat')
    } : target(-1),
    forward: target(1),
    selectedId:
      page || empty || claw
        ? undefined
        : windowTabKey({ profile, sid: requested, draftKey, gateway: draftKey ? undefined : shared?.id }),
  }
}

export function updateTabLabels(tabs: WindowTab[]) {
  const s = get()
  const changes = new Map<string, { title?: string; busy?: boolean; unread?: boolean }>()
  for (const tab of tabs) {
    if (remoteTab(tab, s.gatewayTabs) || tab.draftKey) continue
    const thread = s.threads[localTabKey(tab)]
    const bot = s.bots.find((b) => b.id === tab.profile)
    const side = sessionTab(tab)
    const raw = side ? thread?.title : bot?.name
    const unread = !!(s.gatewayTabs?.enabled && (side ? thread?.unread || (tab.sid && s.sideUnread.get(tab.profile)?.has(tab.sid)) : bot && hasUnread(bot, s.prefs)))
    const title = s.gatewayTabs?.enabled ? gatewayTabLabel(raw) : raw
    const busy = !!s.gatewayTabs?.enabled && tabIsBusy(tab)
    if ((title && title !== tab.title) || !!tab.busy !== busy || !!tab.unread !== unread)
      changes.set(windowTabKey(tab), {
        title: title || tab.title,
        busy: busy || undefined,
        unread: unread || undefined,
      })
  }
  if (changes.size)
    void editWindowBook((book) => ({
      ...book,
      tabs: book.tabs.map((tab) => {
        const change = changes.get(windowTabKey(tab))
        return change ? { ...tab, ...change } : tab
      }),
    }))
}
