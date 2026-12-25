import { useEffect, useRef } from 'react'
import { favoriteKey } from '../../shared/favoriteBoard'
import { get } from '../../store'

export function useFavoriteKeys(run: { add: () => void; search: () => void; run: (index: number) => void }) {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    function pressed(e: KeyboardEvent) {
      const s = get()
      const key = favoriteKey(e, s.host?.platform === 'darwin')
      if (key === undefined || e.defaultPrevented || e.isComposing || e.repeat) return
      if (
        s.workspace?.page !== 'quick-actions' ||
        s.modal ||
        s.gatewayOpen ||
        s.discardWork ||
        s.recordingShortcut ||
        document.querySelector('dialog[open],:popover-open,[role="menu"]')
      )
        return
      e.preventDefault()
      if (key === 'add') latest.current.add()
      else if (key === 'search') latest.current.search()
      else latest.current.run(key)
    }
    window.addEventListener('keydown', pressed)
    return () => window.removeEventListener('keydown', pressed)
  }, [])
}
