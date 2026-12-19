import { providerMark } from '../shared/header-model'
import type { Thread } from '../shared/types'
import { primaryWindow } from '../shared/usageLimits'
import { useUsage, useUsageProfile } from './useUsage'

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

export function QuickUsage({ chat, current, fallback }: { chat: Thread; current?: string; fallback?: string }) {
  const { profile, sid, usage } = chat
  const entry = useUsageProfile(profile)
  const { stats, groups, activeSlug, source } = useUsage(entry, {
    sid,
    current: current || chat.modelOverride?.provider || chat.provider,
    fallback,
    gauge: usage?.plan_gauge,
    offline: !!chat.cachedAt,
    quick: true,
  })
  const used = stats.value?.context_tokens ?? usage?.context_used
  const max = stats.value?.context_length ?? usage?.context_max ?? chat.contextLength
  const context =
    used != null && max != null && Number.isFinite(used) && Number.isFinite(max) && used >= 0 && max > 0
  const target = activeSlug.trim().toLowerCase()
  const brand = source === 'status' && target ? providerMark(target) : ''
  const matched = groups.filter(
    (g) => g.slug.toLowerCase() === target || (!!brand && providerMark(g.slug) === brand),
  )
  const group = matched.length === 1 && !matched[0].account ? matched[0] : undefined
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
