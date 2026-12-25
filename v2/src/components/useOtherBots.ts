import { useEffect, useState } from 'react'
import { isRemote } from '../shared/availability'
import { withoutWords, type GatewaySection } from '../shared/gateways'
import { useHQ } from '../store'

const none: GatewaySection[] = []
const gap = 600_000
let full: { own: string; ids: string; at: number; sections: GatewaySection[] } | undefined
/** Bots of the other saved gateways, as open windows and background updates last reported them. With All Gateways
 * Together on, closed ones are asked too, at most every ten minutes. */
export function useOtherBots(wanted: boolean) {
  const own = useHQ((s) => (!s.host ? undefined : isRemote(s.host) ? s.host.gatewayId : ''))
  const ids = useHQ((s) =>
    s.gatewayTabs?.enabled ? JSON.stringify(s.gatewayTabs.gateways.map((g) => g.id)) : '',
  )
  const [sections, update] = useState(none)
  useEffect(() => {
    if (!wanted || own === undefined) return
    let live = true
    const online = (all: GatewaySection[]) =>
      all.filter((section) => section.id !== own && section.state === 'online' && section.bots.length > 0)
    const known = ids && full?.own === own && full.ids === ids ? full : undefined
    void window.hq
      .call('gatewayDirectory', { refresh: false })
      .then(async (all) => {
        const now = online(all)
        // What just answered wins over an older list. A gateway removed since is in neither.
        const join = (older: GatewaySection[]) => [
          ...now,
          ...older.filter(
            (old) =>
              !now.some((section) => section.id === old.id) && all.some((section) => section.id === old.id),
          ),
        ]
        if (live) update(join(known?.sections ?? none))
        if (!ids || (known && Date.now() - known.at < gap)) return
        const read = online(await window.hq.call('gatewayDirectory', { refresh: true }))
        // The kept copy outlives a sign-out by minutes, so it holds no messages.
        full = { own, ids, at: Date.now(), sections: read.map(withoutWords) }
        if (live) update(join(read))
      })
      // A locked vault leaves search with this gateway only. Gateways itself says why.
      .catch(() => {})
    return () => {
      live = false
    }
  }, [wanted, own, ids])
  return sections
}
