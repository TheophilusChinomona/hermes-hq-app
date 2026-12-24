import { uiText } from '../shared/localization'
import { allowance } from '../shared/allowance'
import { providerMark } from '../shared/header-model'
import type { Thread } from '../shared/types'
import { primaryWindow } from '../shared/usageLimits'
import { useUsage, useUsageDirection, useUsageProfile } from './useUsage'

function Meter({
  title,
  value,
  reading,
  detail,
}: {
  title: string
  value: number
  reading: string
  detail: string
}) {
  const clamped = Math.min(100, Math.max(0, value))
  return (
    <div>
      <span className="ellipsis" title={title}>
        {title}
      </span>
      <strong>
        {reading}
      </strong>
      <progress aria-label={title} aria-valuetext={reading} value={clamped} max={100} />
      <small className="ellipsis" title={detail}>
        {detail}
      </small>
    </div>
  )
}

export function QuickUsage({ chat, current, fallback }: { chat: Thread; current?: string; fallback?: string }) {
  const direction = useUsageDirection()
  const { profile, sid, usage } = chat
  const entry = useUsageProfile(profile)
  const { stats, groups, activeSlug } = useUsage(entry, {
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
  const exact = groups.filter((g) => g.slug.toLowerCase() === target)
  const brand = !exact.length && target ? providerMark(target) : ''
  const matched = exact.length
    ? exact
    : brand
      ? groups.filter((g) => providerMark(g.slug) === brand)
      : []
  const group = matched.length === 1 && !matched[0].pooled ? matched[0] : undefined
  const plan =
    group?.status === 'Rate limited' || group?.status === 'Paused'
      ? undefined
      : group && primaryWindow({ ...group, windows: group.windows.filter((w) => !w.modelOnly) })
  const reading = plan && group && allowance(plan.left, group.precision, direction)
  const contextPercent = context ? Math.min(100, Math.round((100 * used) / max)) : 0
  if (!context && !plan) return null
  return (
    <div className="quick-usage">
      {context && (
        <Meter
          title={uiText("Context")}
          reading={contextPercent + '% used'}
          value={contextPercent}
          detail={used.toLocaleString() + ' used · ' + Math.max(0, max - used).toLocaleString() + ' left'}
        />
      )}
      {plan && reading && (
        <Meter
          title={plan.label}
          value={reading.fill}
          reading={reading.text}
          detail={
            plan.resetsAt
              ? 'Resets ' +
                new Date(plan.resetsAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
              : (direction === 'used' && plan.usedDetail) || plan.detail || uiText("Plan allowance")
          }
        />
      )}
    </div>
  )
}
