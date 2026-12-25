import { create } from 'zustand'
import type { State } from './store'
import { uiText } from './shared/localization'
import { string } from './shared/identity'
import { hiddenBody } from './shared/displayContent'
import { notificationPreview } from './shared/notificationPreview'
import { alertsOn, chatLayout, type Notice } from './shared/notifications'
import { PresenceGate, type PresenceKind } from './shared/presenceGate'
import { screenTool } from './shared/botPresence'
import type { Bot, DesktopEvent } from './shared/types'

export type PresencePeek = { profile: string; kind: PresenceKind }
export const usePresencePeek = create<{ peek?: PresencePeek }>(() => ({}))
export function closePresencePeek(profile?: string, kind?: PresenceKind) {
  const { peek } = usePresencePeek.getState()
  if (peek && (!profile || peek.profile === profile) && (!kind || peek.kind === kind))
    usePresencePeek.setState({ peek: undefined })
}
export const presenceWords: Record<PresenceKind, string> = {
  browser: '%@ is using its browser',
  screen: '%@ is using its screen',
  browserAsk: '%@ needs you in its browser',
}

const gate = new PresenceGate()
let gateway: string | undefined
type Start = Extract<DesktopEvent, { kind: 'chat' }>
/** A Bot starting its screen or browser. In the open window it gets a banner with Watch, elsewhere a desktop alert.
 * Returns true when the ordinary alert has nothing left to say. */
export function presenceStarted(
  ev: Start,
  bot: Bot,
  state: State,
  front: boolean,
  tell: (notice: Notice) => void,
) {
  const tool = string(ev.payload.name) || string(ev.payload.tool_name)
  if (ev.type !== 'tool.start' || !screenTool(tool)) return false
  if (state.host?.engine === 'openclaw' || hiddenBody(ev.payload)) return false
  if (gateway !== state.host?.gatewayId) {
    gateway = state.host?.gatewayId
    gate.reset()
  }
  const { mainVisible, replyVisible } = chatLayout(state)
  const shown =
    front &&
    [mainVisible && state.key, replyVisible && state.reply?.key].some(
      (key) => !!key && state.threads[key]?.profile === ev.profile,
    )
  const notice = gate.decide({
    profile: ev.profile,
    tool,
    on: bot.computerAlert !== false && alertsOn(state.prefs, ev.profile, 'computer'),
    chatShown: shown,
    screenOpen: state.modal === 'screen',
    watching: state.modal === 'watchBrowser' && state.target === ev.profile,
  })
  if (!notice) return true
  // A dialog covers the banner's place, so the desktop alert speaks instead.
  if (front && !state.modal && !state.gatewayOpen && !state.recording) {
    showPresencePeek({ profile: ev.profile, kind: notice })
    return true
  }
  if (notice === 'screen') return false
  tell({
    profile: ev.profile,
    sid: ev.sid,
    category: 'computer',
    eventId: 'browsing:' + ev.profile,
    occurrence: ev.run || String(ev.seq ?? ''),
    open: 'browser',
    expires: Date.now() + 90_000,
    title: notificationPreview(bot.name, 160),
    detail: uiText('Using its browser'),
  })
  return true
}
export function showPresencePeek(peek: PresencePeek) {
  usePresencePeek.setState({ peek })
}
