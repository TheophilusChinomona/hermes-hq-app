import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import { useCallback, useSyncExternalStore } from 'react'
import { get, useHQ } from '../store'
import { chatLayout, narrowQuery, overlayQuery } from '../shared/notifications'
import { useMedia } from './ui'

function subscribe(notify: () => void) {
  onVisibilityChange(notify)
  return () => offVisibilityChange(notify)
}
const shown = () => !windowHidden()

export function useChatVisibility(key: string, panel = false) {
  const visible = useSyncExternalStore(subscribe, shown)
  const narrow = useMedia(narrowQuery)
  const overlay = useMedia(overlayQuery)
  const covered = useHQ((s) => chatLayout(s, narrow, overlay).covered)
  const chat = useHQ((s) => s.key === key && chatLayout(s, narrow, overlay).open)
  // A timeout or a pending RPC can finish before React runs effect cleanup.
  const canRead = useCallback(() => {
    const state = get()
    const { open, covered } = chatLayout(state)
    return shown() && state.status === 'online' && state.key === key && open && (panel || !covered)
  }, [key, panel])
  return { visible: visible && chat && (panel || !covered), covered, canRead }
}
