import type { State } from './store'
import { isForeground } from './shared/notifications'
import { windowHidden, onVisibilityChange, offVisibilityChange } from './windowVisibility'

export function viewingChat(s: State, focused: boolean) {
  if (
    !focused ||
    s.status !== 'online' ||
    s.host?.platform !== 'darwin' ||
    s.host.engine === 'openclaw' ||
    s.host.readOnly ||
    s.preview ||
    s.viewer
  )
    return
  const key = s.reply?.key && isForeground(s.reply.key, s, true) ? s.reply.key : s.key
  const t = s.threads[key]
  if (
    !t?.sid ||
    t.error ||
    t.loading ||
    t.cachedAt ||
    !isForeground(key, s, true) ||
    !s.bots.some((b) => b.id === t.profile && !b.members && !b.hidden)
  )
    return
  return { profile: t.profile, session: t.sid }
}

export function startViewing(get: () => State, subscribe: (listener: () => void) => () => void) {
  let last: ReturnType<typeof viewingChat>
  const send = (renew = false) => {
    const target = viewingChat(get(), document.hasFocus() && !windowHidden())
    if ((!renew || !target) && last?.profile === target?.profile && last?.session === target?.session) return
    last = target
    void window.hq.call('gatewayViewing', target).catch(() => {})
  }
  const refresh = () => send()
  const clear = () => {
    if (last) void window.hq.call('gatewayViewing', undefined).catch(() => {})
    last = undefined
  }
  const stop = subscribe(refresh)
  window.addEventListener('blur', clear)
  window.addEventListener('focus', refresh)
  window.addEventListener('resize', refresh)
  window.addEventListener('pagehide', clear)
  onVisibilityChange(refresh)
  const timer = setInterval(() => send(true), 20_000)
  refresh()
  return () => {
    clearInterval(timer)
    stop()
    offVisibilityChange(refresh)
    window.removeEventListener('blur', clear)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('resize', refresh)
    window.removeEventListener('pagehide', clear)
    clear()
  }
}
