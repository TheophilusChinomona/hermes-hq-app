import { useEffect } from 'react'
import { useHQ } from '../store'
import { isOpenClaw } from '../shared/availability'
import { offVisibilityChange, onVisibilityChange, windowHidden } from '../windowVisibility'

/** The list is followed while this window is connected (src/needAlerts.ts). A view that shows it asks
 * again as it appears, which also finds a browser add-on that was installed since. */
export function useBrowserFollow() {
  const ready = useHQ((s) => s.status === 'online' && !!s.host && !isOpenClaw(s.host))
  useEffect(() => {
    if (!ready) return
    // A gateway without the browser add-on has nothing to show, so there is nothing to report here.
    const ask = () => {
      if (!windowHidden()) void window.hq.call('browserActivity', { on: true }).catch(() => {})
    }
    ask()
    onVisibilityChange(ask)
    return () => offVisibilityChange(ask)
  }, [ready])
}
