import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import { useCallback, useSyncExternalStore } from 'react'
import { get, useHQ, type State } from '../store'
import { useMedia } from './ui'

function subscribe(notify: () => void) {
  onVisibilityChange(notify)
  return () => offVisibilityChange(notify)
}
const shown = () => !windowHidden()
const overlayQuery = '(max-width:1049px)'
const coversChat = (s: State) => s.browserOpen || !!s.reply || s.floatInfo
const chatOpen = (s: State, key: string) =>
  s.key === key && !s.workspace && !s.sidebarOpen && !s.noChat && !s.manage && !s.gatewayOpen && !s.modal

export function useChatVisibility(key: string, panel = false) {
  const visible = useSyncExternalStore(subscribe, shown)
  const overlay = useMedia(overlayQuery)
  const covered = useHQ((s) => overlay && coversChat(s))
  const chat = useHQ((s) => chatOpen(s, key))
  // A timeout or a pending RPC can finish before React runs effect cleanup.
  const canRead = useCallback(() => {
    const state = get()
    return (
      shown() &&
      state.status === 'online' &&
      chatOpen(state, key) &&
      (panel || !coversChat(state) || !matchMedia(overlayQuery).matches)
    )
  }, [key, panel])
  return { visible: visible && chat && (panel || !covered), covered, canRead }
}
