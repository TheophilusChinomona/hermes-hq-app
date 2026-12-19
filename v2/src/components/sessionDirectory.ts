import { useLayoutEffect, useMemo, useState } from 'react'
import { useHQ } from '../store'
import { collect, gatewayScope, type ProfileResults } from '../sessionReads'

export { collect }

export function useGatewayScope() {
  const host = useHQ((s) => s.host)
  const tab = useHQ((s) => s.gatewayTabs?.id)
  return useMemo(() => gatewayScope(host, tab), [host, tab])
}

export function useDirectory() {
  const bots = useHQ((s) => s.bots).filter((b) => !b.members && !b.hidden)
  const owner = useGatewayScope()
  const profiles = bots.map((b) => b.id)
  return { bots, profiles, signature: JSON.stringify([owner, profiles]) }
}

// Keep matching rows mounted through refreshes. Each profile replaces its
// own rows, never the remaining profiles' still-valid pages.
export function useProfileResults<T>(
  profiles: string[],
  request: (profile: string, signal: AbortSignal) => Promise<T>,
  scope: unknown[],
  refresh: unknown[],
  enabled = true,
) {
  const key = JSON.stringify(scope)
  const owner = useMemo(() => ({ key }), [key])
  const [tick, retry] = useState(0)
  const stamp = JSON.stringify([...refresh, tick, enabled])
  const generation = useMemo(() => ({ owner, stamp }), [owner, stamp])
  const [page, setPage] = useState<{
    owner: typeof owner
    generation: typeof generation
    value: ProfileResults<T>
    done: boolean
  }>()
  useLayoutEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    void collect(profiles, (id) => request(id, signal), signal, (value, done) => {
      setPage((old) => {
        if (!done && old?.owner === owner) {
          const results = new Map(old.value.results)
          for (const id of value.failures) results.delete(id)
          for (const [id, data] of value.results) results.set(id, data)
          return { owner, generation, value: { results, failures: value.failures }, done }
        }
        return { owner, generation, value, done }
      })
    })
    return () => controller.abort()
  }, [generation])
  const value = page?.owner === owner ? page.value : undefined
  const pending = enabled && (page?.generation !== generation || !page.done)
  return { value, pending, loading: pending && !value, reload: () => retry((n) => n + 1) }
}

export function projectBotChoice(saved: string, ids: Set<string>, profile: string) {
  if (saved) return ids.has(saved) ? saved : 'ask'
  return ids.size === 1 ? profile : 'ask'
}
