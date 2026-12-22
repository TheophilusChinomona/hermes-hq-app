import { uiText } from '../shared/localization'
import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import { usageSource } from '../gatewayUsage'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ProfileUsage } from './railUsage'
import { threadFor, useStatus, useUsage, useUsageProfile } from './useUsage'
import { RefreshCw } from 'lucide-react'
import { useHQ } from '../store'
import { providerMark } from '../shared/header-model'
import { activePlanWindows, canWarmUsage, type ProviderLimits } from '../shared/usageLimits'
import { usageAccounts, UsageMeter } from './UsageMeter'
import { Button } from './ui'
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

export function useWarmUsage(entry: ProfileUsage, catalog: ReturnType<typeof useUsage>['catalog'], rows: ReturnType<typeof useUsage>['rows']) {
  // Check for a cold allowance after one second. Keep the later readbacks
  // for slow pools without polling the separate on-demand endpoint.
  useEffect(() => {
    if (!catalog.value || catalog.loading) return
    const manualPending = entry.manualWarm && !entry.warmTries
    const ordinary = rows.filter(canWarmUsage)
    const cold = ordinary.some((p) =>
      (!p.usage && !p.plan_usage && p.limit?.scope !== 'account') ||
      (Array.isArray(p.usage?.accounts) && p.usage.accounts.some((a) => a?.state === 'unknown' && !a.windows?.length)),
    )
    if (!cold && !(manualPending && ordinary.length)) return
    const warmDelays = cold ? [1000, 3000, 6000] : [4000]
    const attempt = entry.warmTries
    if (entry.warmTries >= warmDelays.length) return
    const delay = Math.max(0, catalog.at + warmDelays[entry.warmTries] - Date.now())
    const retry = () => {
      if (windowHidden()) return
      offVisibilityChange(retry)
      if (entry.warmTries !== attempt || entry.catalog.snapshot().at !== catalog.at) return
      entry.warmTries++
      entry.catalog.invalidate()
    }
    const timer = window.setTimeout(() => {
      if (windowHidden()) onVisibilityChange(retry)
      else retry()
    }, delay)
    return () => {
      window.clearTimeout(timer)
      offVisibilityChange(retry)
    }
  }, [catalog.value, catalog.loading, catalog.at, entry])

}

function Limits({ profile, sid, entry }: {
  profile: string
  sid?: string
  entry: ProfileUsage
}) {
  const running = useHQ((s) => threadFor(s, profile)?.running)
  const current = useHQ((s) => {
    const t = threadFor(s, profile)
    return t?.modelOverride?.provider || t?.provider || s.bots.find((b) => b.id === profile)?.provider
  })
  const gauge = useHQ((s) => threadFor(s, profile)?.usage?.plan_gauge)
  const { catalog, rows, requested, stats, groups, limits } = useUsage(entry, { sid, current, gauge })

  const previous = useRef({ sid, running })
  useEffect(() => {
    if (previous.current.sid === sid && previous.current.running && running === false) entry.refresh()
    previous.current = { sid, running }
  }, [sid, running, entry])
  useWarmUsage(entry, catalog, rows)
  const loading = limits.loading || stats.loading
  const failed = !!limits.error
  if (!groups.length && !failed && !requested && !loading) return null
  const reload = () => { if (!loading) limits.reload() }
  return <RailMeters groups={groups} loading={loading} failed={failed} reload={reload} />
}

function RailMeters({ groups, loading, reload, failed, refreshing, delayed }: {
  groups: ProviderLimits[]
  loading: boolean
  reload: () => void
  failed: boolean
  refreshing?: boolean
  delayed?: boolean
}) {
  const rail = useRef<HTMLElement>(null)
  const restore = useRef(false)
  useLayoutEffect(() => {
    if (groups.length && restore.current) {
      restore.current = false
      if (document.activeElement === document.body)
        rail.current?.querySelector<HTMLButtonElement>('.limit-meter')?.focus({ preventScroll: true })
    }
  }, [groups.length])
  const title = failed
    ? 'Couldn’t load limits. Try refreshing.'
    : loading
      ? 'Loading usage limits…'
      : delayed
        ? 'Provider limits are still updating. Refresh to check again.'
        : refreshing
          ? 'Provider is refreshing usage limits. Refresh usage limits.'
          : 'No limits reported. Refresh usage limits.'
  return (
    <section ref={rail} className="rail-limits" aria-label={uiText("Usage limits")}>
      {groups.length ? (
        <>
          <MeterList groups={groups} reload={reload} loading={loading} />
          {!loading && delayed && (
            <>
              <Button
                icon={RefreshCw}
                label={uiText("Refresh usage limits")}
                busy={loading}
                aria-disabled={loading}
                title={title}
                onClick={() => { if (!loading) reload() }}
              />
              <span className="sr-only" role="status">
                Provider limits are still updating. Try refreshing again.
              </span>
            </>
          )}
        </>
      ) : (
        <>
          <Button
            icon={RefreshCw}
            label={uiText("Refresh usage limits")}
            busy={loading}
            aria-disabled={loading}
            onFocus={() => { restore.current = true }}
            onBlur={() => { restore.current = false }}
            title={title}
            onClick={() => { if (!loading) reload() }}
          />
          {!loading && (refreshing || delayed) && (
            <span className="sr-only" role="status">
              {delayed
                ? 'Provider limits are still updating. Try refreshing again.'
                : 'Updating provider limits…'}
            </span>
          )}
        </>
      )}
    </section>
  )
}

function OpenClawLimits({ profile, entry }: { profile: string; entry: ProfileUsage }) {
  const running = useHQ((s) => threadFor(s, profile)?.running)
  const current = useHQ((s) => {
    const t = threadFor(s, profile)
    return t?.modelOverride?.provider || t?.provider || s.bots.find((b) => b.id === profile)?.provider || ''
  })
  const wasRunning = useRef(running)
  const result = useStatus(entry)
  const reload = () => {
    if (windowHidden()) return
    entry.statusTries = 0
    entry.status.invalidate()
  }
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
  if (!groups.length && !result.error && !result.value?.refreshing && !result.loading) return null
  const refreshing = !!result.value?.refreshing && !result.refreshExhausted
  const delayed = !!result.value?.refreshing && !!result.refreshExhausted
  return (
    <RailMeters
      groups={groups}
      failed={!!result.error}
      loading={result.loading}
      refreshing={refreshing}
      delayed={delayed}
      reload={reload}
    />
  )
}

export function UsageLimits() {
  const profile = useHQ((s) => s.workspace?.profile || s.active)
  const sid = useHQ((s) => threadFor(s, profile)?.sid)
  const enabled = useHQ(
    (s) =>
      !s.railHidden && s.status === 'online' &&
      s.bots.some((b) => b.id === profile && !b.members) &&
      (!!s.workspace || s.threads[s.key]?.profile === profile),
  )
  const source = useHQ((s) => usageSource(s.host))
  const entry = useUsageProfile(profile)
  if (!enabled || source === 'unavailable') return null
  if (source === 'status') return <OpenClawLimits key={entry.id} entry={entry} profile={profile} />
  return <Limits key={entry.id} profile={profile} sid={sid} entry={entry} />
}
