import { useEffect, useEffectEvent } from 'react'

/** Re-read an open model menu after Hermes refreshes its list. One refresh moves
 * the gateway's signature twice, so nearby events join a single read. */
export function useCatalogChanges(profile: string, reload: () => void) {
  const read = useEffectEvent(reload)
  useEffect(() => {
    let timer: number | undefined
    const off = window.hq.listen((event) => {
      if (event.kind !== 'usageChanged' || event.profile !== profile || event.accounts) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => read(), 600)
    })
    return () => {
      off()
      window.clearTimeout(timer)
    }
  }, [profile])
}
