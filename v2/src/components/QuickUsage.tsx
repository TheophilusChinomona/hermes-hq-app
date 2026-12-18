import type { ModelOptionProvider } from '../../vendor/hermes/gateway-contract.generated'
import { providerMark } from '../shared/header-model'
import type { Thread } from '../shared/types'
import { matchesProvider, onDemand, primaryWindow, providerLimits } from '../shared/usageLimits'
import { useHQ } from '../store'
import { useResource } from './ui'

function formatPercent(value: number, precision: number) {
  const clamped = Math.min(100, Math.max(0, value))
  const text = clamped.toFixed(precision)
  if (clamped > 0 && Number(text) === 0) return precision ? '<0.1%' : '<1%'
  if (clamped < 100 && Number(text) === 100) return precision ? '>99.9%' : '>99%'
  return text + '%'
}

function Meter({
  title,
  value,
  precision = 0,
  detail,
  used = false,
}: {
  title: string
  value: number
  precision?: number
  detail: string
  used?: boolean
}) {
  const clamped = Math.min(100, Math.max(0, value))
  return (
    <div>
      <span className="ellipsis" title={title}>
        {title}
      </span>
      <strong>
        {formatPercent(clamped, precision)} {used ? 'used' : 'left'}
      </strong>
      <progress aria-label={title} value={clamped} max={100} />
      <small className="ellipsis" title={detail}>
        {detail}
      </small>
    </div>
  )
}

export function QuickUsage({
  chat,
  provider,
  providers,
}: {
  chat: Thread
  provider?: string
  providers: ModelOptionProvider[]
}) {
  const online = useHQ((s) => s.status === 'online') && !chat.cachedAt
  const claw = useHQ((s) => s.host?.engine === 'openclaw')
  const clawUsage = useHQ((s) => !!s.host?.clawCatalogs?.usage)
  const live = online && !claw
  const { profile, sid, usage } = chat
  const now = Date.now()
  const activeRow = provider ? providers.find((p) => matchesProvider(p, provider)) : undefined
  const activeSlug = activeRow?.slug ?? provider ?? ''
  const needsDemand = live && !!activeRow && onDemand(activeRow)
  const liveGauge =
    usage?.plan_gauge && (!usage.plan_gauge.resets_at_ms || usage.plan_gauge.resets_at_ms > now)
      ? usage.plan_gauge
      : undefined
  const needsBars =
    live &&
    activeSlug.toLowerCase() === 'nous' &&
    !activeRow?.is_user_defined &&
    !(activeRow?.plan_usage?.gauges?.length || activeRow?.plan_usage?.paused_reason) &&
    !liveGauge
  const stats = useResource(
    async () => (live && sid ? window.hq.rpc(profile, 'session.stats', { session_id: sid }) : undefined),
    [live, profile, sid],
  )
  const demand = useResource(
    async () =>
      needsDemand
        ? window.hq
            .rpc(profile, 'model.options', { picker_usage: true, include_unconfigured: false })
            .then((r) => (Array.isArray(r?.providers) ? r.providers : []))
            .catch(() => [])
        : undefined,
    [needsDemand, profile, activeSlug],
    true,
  )
  const bars = useResource(
    async () => (needsBars ? window.hq.rpc(profile, 'usage.bars', {}).catch(() => undefined) : undefined),
    [needsBars, profile],
    true,
  )
  const clawLimits = useResource(
    async () =>
      online && claw && clawUsage && provider
        ? window.hq.call('clawUsage', { profile }).catch(() => undefined)
        : undefined,
    [online, claw, clawUsage, profile, provider],
    true,
  )
  const used = stats.value?.context_tokens ?? usage?.context_used
  const max = stats.value?.context_length ?? usage?.context_max ?? chat.contextLength
  const context =
    used != null && max != null && Number.isFinite(used) && Number.isFinite(max) && used >= 0 && max > 0
  let group = undefined
  if (live && provider) {
    const groups = providerLimits({
      providers,
      current: provider,
      demand: demand.value,
      bars: bars.value,
      stats: stats.value,
      gauge: liveGauge,
      now,
    }).filter((g) => g.slug.toLowerCase() === activeSlug.toLowerCase())
    if (groups.length === 1 && !groups[0].account) group = groups[0]
  } else if (online && claw && provider && clawLimits.value?.groups.length) {
    const target = provider.trim().toLowerCase()
    const brand = providerMark(target)
    const matched = clawLimits.value.groups.filter(
      (g) => g.slug.toLowerCase() === target || (!!brand && providerMark(g.slug) === brand),
    )
    if (matched.length === 1) {
      const windows = matched[0].windows.filter((w) => !w.resetsAt || w.resetsAt > now)
      if (windows.length) group = { ...matched[0], windows }
    }
  }
  const plan =
    group?.status === 'Rate limited'
      ? undefined
      : group && primaryWindow({ ...group, windows: group.windows.filter((w) => !w.modelOnly) })
  if (!context && !plan) return null
  return (
    <div className="quick-usage">
      {context && (
        <Meter
          used
          title="Context"
          value={Math.min(100, Math.round((100 * used) / max))}
          detail={used.toLocaleString() + ' used · ' + Math.max(0, max - used).toLocaleString() + ' left'}
        />
      )}
      {plan && group && (
        <Meter
          title={plan.label}
          value={group.precision ? plan.left : Math.round(plan.left)}
          precision={group.precision}
          detail={
            plan.resetsAt
              ? 'Resets ' +
                new Date(plan.resetsAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
              : plan.detail || 'Plan allowance'
          }
        />
      )}
    </div>
  )
}
