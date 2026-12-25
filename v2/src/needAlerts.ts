import { isOpenClaw } from './shared/availability'
import { uiText } from './shared/localization'
import {
  BrowserAsks,
  browserEvent,
  browserNotice,
  callEvent,
  callNotice,
  updateNotice,
} from './shared/needNotices'
import { closePresencePeek, showPresencePeek } from './presenceAlerts'
import { alertsOn, isForeground, type Notice } from './shared/notifications'
import type { DesktopEvent } from './shared/types'
import { chatIds } from './shared/browserActivity'
import { usePresence } from './botPresence'
import {
  clearNotices,
  get,
  guardWorkspace,
  modal,
  navigate,
  openAgent,
  returnToCall,
  toast,
  useHQ,
} from './store'
import { windowHidden } from './windowVisibility'
import { showUpdate } from './hermesUpdates'

const front = () => document.hasFocus() && !windowHidden()
/** That chat is in front of the person, so it already says so itself. */
function chatShown(profile: string, sid: string) {
  const state = get()
  return [state.key, state.reply?.key].some((key) => {
    const thread = key ? state.threads[key] : undefined
    return (
      !!thread &&
      thread.profile === profile &&
      chatIds(thread).includes(sid) &&
      isForeground(key!, state, front())
    )
  })
}
function tell(notice?: Notice) {
  if (notice) void window.hq.call('notify', notice).catch(() => {})
}

type Target = Extract<DesktopEvent, { kind: 'navigate' }>
function open({ action, profile, sid, item }: Target) {
  const state = get()
  const updating = action === 'need.update'
  if (
    state.gatewayOpen ||
    state.discardWork ||
    state.recording ||
    (state.modal &&
      !(updating && state.modal === 'agent') &&
      !(state.modal === 'watchBrowser' && action === 'need.browser'))
  )
    return toast(uiText('Finish the open action in this window first.'))
  if (updating) return showUpdate(item ?? '') || openAgent('system', 'maintenance')
  if (!profile || !state.bots.some((bot) => bot.id === profile && !bot.members))
    return toast(uiText('This Bot is no longer available.'))
  if (action === 'need.browser') return modal('watchBrowser', profile)
  if (action === 'need.job') return navigate('jobs', profile, item)
  if (action === 'need.call' && sid && item)
    guardWorkspace(() => void returnToCall({ profile, sid }, item).catch(toast))
}

/** Alerts for things that wait outside a chat's own messages: a bot's browser, a phone call, a Hermes update. */
export function startNeedAlerts() {
  const asks = new BrowserAsks()
  // Followed for as long as this window is connected, so an ask is heard behind other apps too.
  const follow = () => {
    const { status, host } = get()
    if (status === 'online' && host && !isOpenClaw(host))
      void window.hq.call('browserActivity', { on: true }).catch(() => {
        /* No browser add-on on this gateway. */
      })
  }
  const stopEvents = window.hq.listen((event) => {
    if (event.kind === 'releaseTools') return follow()
    if (event.kind === 'navigate' && event.action.startsWith('need.')) return open(event)
    if (event.kind === 'callAsked') {
      const { prefs, modal: page } = get()
      if (!event.question) return clearNotices({ profile: event.profile, eventId: callEvent(event.call) })
      if ((page === 'phone' && front()) || chatShown(event.profile, event.sid)) return
      return tell(callNotice(event, prefs))
    }
    if (event.kind === 'updateEnded') {
      const { prefs, modal: page, agentRoute } = get()
      if (
        event.own &&
        front() &&
        page === 'agent' &&
        agentRoute?.page === 'system' &&
        agentRoute.query === 'maintenance'
      )
        return
      tell(updateNotice(event, prefs))
    }
  })
  const stopBrowsers = usePresence.subscribe((state, old) => {
    if (state.browsers === old.browsers) return
    const { asks: fresh, over } = asks.read(state.browsers)
    for (const row of over) {
      clearNotices({ profile: row.profile, eventId: browserEvent(row.id) })
      closePresencePeek(row.profile, 'browserAsk')
    }
    const { bots, prefs, modal: page, target } = get()
    let banner = false
    for (const ask of fresh) {
      const bot = bots.find((item) => item.id === ask.profile)
      // The Bot's own switch covers its asks too. A mute never does.
      if (
        !bot ||
        bot.computerAlert === false ||
        chatShown(ask.profile, ask.driver) ||
        (page === 'watchBrowser' && target === bot.id && front())
      )
        continue
      // The window has room for one banner, so another Bot's ask is a desktop alert.
      if (!banner && front() && !page && alertsOn(prefs, bot.id, 'questions')) {
        banner = true
        showPresencePeek({ profile: bot.id, kind: 'browserAsk' })
      } else tell(browserNotice(ask, bot.name, prefs))
    }
  })
  const stopStore = useHQ.subscribe((state, old) => {
    if (
      state.host?.gatewayId !== old.host?.gatewayId ||
      state.host?.account?.user !== old.host?.account?.user
    )
      asks.forget()
    if (state.status !== old.status || state.host !== old.host) follow()
  })
  follow()
  return () => {
    stopEvents()
    stopBrowsers()
    stopStore()
  }
}
