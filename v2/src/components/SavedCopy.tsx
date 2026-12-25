import { useEffect, useRef } from 'react'
import { uiText } from '../shared/localization'
import { useHQ } from '../store'

/** Says a page is this Mac's copy from an earlier connection, and reads it again once the gateway is back. */
export function SavedCopy({ at, reload }: { at?: number; reload: () => void }) {
  const online = useHQ((s) => s.status === 'online')
  const again = useRef(reload)
  again.current = reload
  useEffect(() => {
    if (at && online) again.current()
  }, [!at, online])
  if (!at) return null
  return (
    <p className="hint session-index-note" role="status">
      {uiText('Last saved')} {new Date(at).toLocaleString()} · {uiText('Reconnect to refresh')}
    </p>
  )
}
/** The oldest copy among several pages. */
export const savedSince = (pages?: Iterable<{ savedAt?: number }>) =>
  [...(pages ?? [])].reduce<number | undefined>(
    (at, page) => (page.savedAt && (!at || page.savedAt < at) ? page.savedAt : at),
    undefined,
  )
