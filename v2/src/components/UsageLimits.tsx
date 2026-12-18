import { gatewayStatus, usageSource } from '../gatewayUsage'
import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useHQ, type State } from '../store'
import { providerMark } from '../shared/header-model'
import { activePlanWindows, onDemand, providerLimits, type ProviderLimits } from '../shared/usageLimits'
import { usageAccounts, UsageMeter } from './UsageMeter'
import { Button, Spinner, useResource } from './ui'
import './UsageLimits.css'

function MeterList({
  groups,
  loading,
  reload,
}: {
  groups: ProviderLimits[]
  loading: boolean
  reload: () => void
}) {
  const [list, setList] = useState<HTMLDivElement | null>(null)
  const accounts = usageAccounts(groups)
  // Cap the capsule at three marks, including the overflow count.
  const visible = groups.length > 3 ? 2 : groups.length
  return (
    <div className="limit-list" ref={setList}>
      <div className="limit-stack">
        {accounts.slice(0, visible).map(({ key, item }) => (
          <UsageMeter
            key={key}
            host={list}
            groups={[item]}
            accounts={accounts}
            reload={reload}
            loading={loading}
          />
        ))}
        {visible < groups.length && (
          <UsageMeter
            key="more"
            host={list}
            groups={groups.slice(visible)}
            accounts={accounts}
            reload={reload}
            loading={loading}
          />
        )}
      </div>
    </div>
  )
}

// A workspace can target a different Bot while the original chat stays mounted.
function threadFor(s: State, profile: string) {
  const thread = s.threads[s.key]
  return thread?.profile === profile && !thread.loading ? thread : undefined
}

function Limits({ profile, sid }: { profile: string; sid?: string }) {
  const [revision, refresh] = useState(0)
  const [manual, request] = useState(0)
  const running = useHQ((s) => threadFor(s, profile)?.running)
  const current = useHQ((s) => {
    const t = threadFor(s, profile)
    return t?.modelOverride?.provider || t?.provider || s.bots.find((b) => b.id === profile)?.provider
  })
  const gauge = useHQ((s) => threadFor(s, profile)?.usage?.plan_gauge)
  const catalog = useResource(
    () => window.hq.rpc(profile, 'model.options', { include_unconfigured: false, picker_usage: false }),
    [profile, revision],
    true,
  )
  const rows = Array.isArray(catalog.value?.providers) ? catalog.value.providers : []
  const requested = rows
    .filter((p) => p && onDemand(p))
    .map((p) => p.slug)
    .sort()
    .join(',')
  // On-demand providers are queried once on selection and on explicit refresh.
  const demand = useResource(
    async () => {
      if (!requested) return
      const result = await window.hq.rpc(profile, 'model.options', {
        picker_usage: true,
        include_unconfigured: false,
      })
      return {
        requested,
        providers: Array.isArray(result?.providers) ? result.providers : [],
        at: Date.now(),
      }
    },
    [profile, requested, manual],
    true,
  )
  const stats = useResource(
    async () => (sid ? window.hq.rpc(profile, 'session.stats', { session_id: sid }) : undefined),
    [profile, sid, revision],
    true,
  )
  const now = Date.now()
  const liveGauge = gauge && (!gauge.resets_at_ms || gauge.resets_at_ms > now) ? gauge : undefined
  const nous = rows.find((row) => row?.slug === 'nous')
  const nousHasPlan = !!(nous?.plan_usage?.gauges?.length || nous?.plan_usage?.paused_reason)
  const credits = nous
    ? !nous.is_user_defined && nous.authenticated !== false && !nousHasPlan && !liveGauge
    : current === 'nous' && !catalog.loading && !liveGauge
  const bars = useResource(
    async () => (credits ? window.hq.rpc(profile, 'usage.bars', {}) : undefined),
    [profile, credits, revision],
    true,
  )

  useEffect(() => {
    const reload = () => {
      if (!document.hidden) refresh((i) => i + 1)
    }
    const stop = window.hq.listen((event) => {
      if (event.kind === 'awake' || (event.kind === 'usageChanged' && event.profile === profile && !event.accounts)) reload()
    })
    document.addEventListener('visibilitychange', reload)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', reload)
    }
  }, [profile])
  const wasRunning = useRef(running)
  useEffect(() => {
    if (wasRunning.current && !running && !document.hidden) refresh((i) => i + 1)
    wasRunning.current = running
  }, [running])
  // Normal catalog reads start Hermes's background fetch. Read back the warm
  // cache up to twice (for slow or multi-account pooled providers), without
  // forcing discovery of every custom model endpoint or polling on-demand rows.
  const warmDelays = [4000, 6000]
  const warm = useRef<{ revision: number; tries: number }>({ revision: -1, tries: 0 })
  const lastRequest = useRef(0)
  useEffect(() => {
    if (!catalog.value || catalog.loading) return
    if (warm.current.revision !== revision) warm.current = { revision, tries: 0 }
    if (warm.current.tries >= warmDelays.length) return
    const manualPending = lastRequest.current !== manual && warm.current.tries === 0
    if (
      !rows.some(
        (p) =>
          p &&
          !p.is_user_defined &&
          p.authenticated !== false &&
          ((manualPending && !onDemand(p)) ||
            (!p.usage && !p.plan_usage) ||
            (Array.isArray(p.usage?.accounts) && p.usage.accounts.some((a) => a?.state === 'unknown'))),
      )
    )
      return
    const delay = warmDelays[warm.current.tries]
    const timer = window.setTimeout(() => {
      warm.current = { revision, tries: warm.current.tries + 1 }
      lastRequest.current = manual
      if (!document.hidden) catalog.reload()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [catalog.value, catalog.loading, revision, manual])

  const [, tick] = useState(0)
  const explicit = demand.value?.requested === requested ? demand.value : undefined
  const staleAt = explicit && explicit.at + 15 * 60_000
  const groups = providerLimits({
    providers: rows,
    current: current || catalog.value?.provider || '',
    demand: demand.error || (staleAt && staleAt <= now) ? [] : explicit?.providers,
    stats: stats.value,
    gauge: liveGauge,
    bars: credits ? bars.value : undefined,
    now,
  })
  const reset = Math.min(
    ...groups.flatMap((g) => [
      ...g.windows.map((w) => w.resetsAt),
      ...g.notes.map((n) => n.resetsAt),
    ]).filter((at): at is number => !!at && at > now),
  )
  const expiry = Math.min(
    reset, staleAt && staleAt > now ? staleAt : Infinity,
    ...groups.flatMap((g) => [...g.windows, ...g.notes].map((w) => w.expiresAt ?? Infinity)).filter(at=>at>now),
  )
  useEffect(() => {
    if (!Number.isFinite(expiry)) return
    let timer: number
    const schedule = () => {
      const remaining = expiry - Date.now()
      if (remaining > 0) timer = window.setTimeout(schedule, Math.min(2_147_483_647, remaining))
      else {
        tick((v) => v + 1)
        if (reset <= Date.now() && !document.hidden) refresh((i) => i + 1)
      }
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [expiry, reset])

  const loading = catalog.loading || demand.loading || stats.loading || bars.loading
  const failed = catalog.error || bars.error || demand.error
  if (!groups.length && !failed && !requested) return null
  const reload = () => {
    if (loading) return
    refresh((i) => i + 1)
    request((i) => i + 1)
  }
  return <RailMeters groups={groups} loading={loading} failed={!!failed} reload={reload} />
}

function RailMeters({ groups, loading, reload, failed }: {
  groups: ProviderLimits[]
  loading: boolean
  reload: () => void
  failed: boolean
}) {
  return (
    <section className="rail-limits" aria-label="Usage limits">
      {groups.length ? (
        <MeterList groups={groups} reload={reload} loading={loading} />
      ) : loading ? (
        <Spinner />
      ) : (
        <Button
          label="Refresh usage limits"
          title={
            failed ? 'Couldn’t load limits. Try refreshing.' : 'No limits reported. Refresh usage limits.'
          }
          icon={RefreshCw}
          onClick={reload}
        />
      )}
    </section>
  )
}

// The gateway can return an asynchronous status. Only retry while it
// explicitly says it is refreshing. Never schedule a periodic catalog read.
const usageDelays = [1000, 2000, 4000, 6000]

function OpenClawLimits({ profile }: { profile: string }) {
  const [revision, refresh] = useState(0)
  const running = useHQ((s) => threadFor(s, profile)?.running)
  const current = useHQ((s) => {
    const t = threadFor(s, profile)
    return t?.modelOverride?.provider || t?.provider || s.bots.find((b) => b.id === profile)?.provider || ''
  })
  const wasRunning = useRef(running)
  const [attempt, retry] = useState(0)
  const result = useResource(() => gatewayStatus(profile), [profile, revision, attempt], true)
  const reload = () => {
    if (document.hidden) return
    retry(0)
    refresh(i => i + 1)
  }
  useEffect(() => {
    const stop = window.hq.listen(event => {
      if (event.kind === 'awake' || (event.kind === 'usageChanged' && event.profile === profile && !event.accounts))
        reload()
    })
    document.addEventListener('visibilitychange', reload)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', reload)
    }
  }, [profile])
  useEffect(() => {
    if (wasRunning.current && !running && (!result.value || Date.now() - result.value.at > 60000)) reload()
    wasRunning.current = running
  }, [running])
  const now = Date.now()
  const activeSlug = current.trim().toLowerCase()
  const activeBrand = activeSlug ? providerMark(activeSlug) : ''
  const isCurrent = (group: ProviderLimits) =>
    !!activeSlug &&
    (group.slug.toLowerCase() === activeSlug ||
      (!!activeBrand && providerMark(group.slug) === activeBrand))
  const groups = activePlanWindows(result.value?.groups ?? [], now)
    .sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)))
  const reset = Math.min(...groups.flatMap(group => group.windows.map(w => w.resetsAt ?? Infinity)))
  useEffect(() => {
    if (result.loading || !result.value) return
    const delay = result.value.refreshing ? usageDelays[attempt] : undefined
    const next = Math.min(reset, delay === undefined ? Infinity : result.value.at + delay)
    if (!Number.isFinite(next)) return
    let timer: number
    const schedule = () => {
      const remaining = next - Date.now()
      if (remaining > 0) timer = window.setTimeout(schedule, Math.min(2_147_483_647, remaining))
      else if (!document.hidden) {
        if (reset <= Date.now()) reload()
        else retry(n => n + 1)
      }
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [result.value, result.loading, reset, attempt])
  if (!groups.length && !result.error && !result.value?.refreshing) return null
  return <RailMeters groups={groups} failed={!!result.error} loading={result.loading} reload={reload} />
}

export function UsageLimits() {
  const profile = useHQ((s) => s.workspace?.profile || s.active)
  const sid = useHQ((s) => threadFor(s, profile)?.sid)
  const enabled = useHQ(
    (s) =>
      s.status === 'online' &&
      s.bots.some((b) => b.id === profile && !b.members) &&
      (!!s.workspace || !!threadFor(s, profile)),
  )
  const account = useHQ((s) => s.host?.account)
  const gateway = useHQ((s) => s.host?.gatewayId)
  const source = useHQ((s) => usageSource(s.host))
  const [login, invalidate] = useState(0)
  const [deferred, defer] = useState(false)
  // A replacement login can have exactly the same provider slugs. Drop
  // every old response, including a still-pending on-demand read.
  useEffect(() => {
    const stop = window.hq.listen(event => {
      if (event.kind !== 'usageChanged' || !event.accounts || event.profile !== profile) return
      defer(document.hidden)
      invalidate(i => i + 1)
    })
    const visible = () => { if (!document.hidden) defer(false) }
    document.addEventListener('visibilitychange', visible)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [profile])
  if (!enabled || deferred) return null
  const key = JSON.stringify([gateway, account, profile, login])
  if (source === 'unavailable') return null
  if (source === 'status') return <OpenClawLimits key={key} profile={profile} />
  return <Limits key={key + '/' + sid} profile={profile} sid={sid} />
}
