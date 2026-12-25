import type { State } from './store'
import type { Viewing } from './shared/types'
import { isForeground, narrowQuery, overlayQuery } from './shared/notifications'
import { windowHidden, onVisibilityChange, offVisibilityChange } from './windowVisibility'

export function viewingChats(s: State, focused: boolean): Viewing[] {
  if (!focused || s.status !== 'online' || !s.host || s.preview || s.viewer) return []
  if (s.modal === 'linkedChat') return s.linkedViewing && !s.gatewayOpen ? [s.linkedViewing] : []
  if (s.host.engine === 'openclaw' || s.host.readOnly) return []
  const chats: Viewing[] = []
  for (const key of [s.key, s.reply?.key]) {
    if (!key || !isForeground(key, s, focused)) continue
    const t = s.threads[key]
    // A runtime subscription ID need not identify a saved conversation.
    if (!t?.sid || !t.storedId || t.subscriptionOnly || t.error || t.loading || t.cachedAt ||
        !s.bots.some(b => b.id === t.profile && !b.members && !b.hidden)) continue
    if (!chats.some(c => c.profile === t.profile && c.session === t.storedId))
      chats.push({ profile: t.profile, session: t.storedId })
  }
  return chats
}

export function startViewing(get: () => State, subscribe: (listener: () => void) => () => void) {
  let last = '[]'
  const send = (renew = false) => {
    const chats = viewingChats(get(), document.hasFocus() && !windowHidden())
    const signature = JSON.stringify(chats)
    if ((!renew || !chats.length) && signature === last) return
    last = signature
    void window.hq.call('gatewayViewing', chats).catch(() => {
      if (last === signature) last = ''
    })
  }
  const refresh = () => send()
  const clear = () => {
    if (last !== '[]') void window.hq.call('gatewayViewing', []).catch(() => {})
    last = '[]'
  }
  const stop = subscribe(refresh)
  const offEvents = window.hq.listen(event => { if (event.kind === 'awake' || event.kind === 'viewingRefresh') send(true) })
  const media = [matchMedia(narrowQuery), matchMedia(overlayQuery)]
  media.forEach(query => query.addEventListener('change', refresh))
  window.addEventListener('blur', clear)
  window.addEventListener('focus', refresh)
  window.addEventListener('pagehide', clear)
  onVisibilityChange(refresh)
  const timer = setInterval(() => send(true), 15_000)
  refresh()
  return () => {
    clearInterval(timer)
    stop()
    offEvents()
    media.forEach(query => query.removeEventListener('change', refresh))
    offVisibilityChange(refresh)
    window.removeEventListener('blur', clear)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pagehide', clear)
    clear()
  }
}
