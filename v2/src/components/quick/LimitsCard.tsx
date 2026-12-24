import { uiText } from '../../shared/localization'
import { allowance } from '../../shared/allowance'
import { providerMark } from '../../shared/header-model'
import type { QuickAction } from '../../shared/quickActions'
import type { Bot } from '../../shared/types'
import { isColdUsage, matchesProvider } from '../../shared/usageLimits'
import { useHQ } from '../../store'
import { ProviderDetails, tone } from '../UsageMeter'
import { useUsage, useUsageDirection, useUsageProfile } from '../useUsage'
import { favoriteSize } from './targets'

const capacity = { mini: 1, small: 1, wide: 4, banner: 4, 'tall-card': 5, large: 6, 'extra-large': 8 }
const reset = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

// Use the same per-gateway, per-Bot readings and reset deadlines as the rail.
// Saving a card stores only its layout. It follows the Bot selected in Favorites.
export function LimitsCard({ bot, action, open }: { bot: Bot; action: QuickAction; open?: () => void }) {
  const online = useHQ(s => s.status === 'online')
  const resolvedBot = useHQ(s =>
    !bot.members
      ? bot
      : s.bots.find(b => b.primary && !b.members) ?? s.bots.find(b => !b.members && !b.hidden) ?? bot,
  )
  const direction = useUsageDirection()
  const entry = useUsageProfile(resolvedBot.id)
  const { groups, rows, activeSlug, limits, now } = useUsage(entry, {
    // A chat override may name a different provider from the Bot's own plan.
    fallback: resolvedBot.provider,
  })
  if (!online) return <small>{uiText("Offline")}</small>
  const provider = rows.find(row => matchesProvider(row, activeSlug)) ?? rows.find(row => row.is_current)
  const targetSlug = (provider?.slug || activeSlug).trim().toLowerCase()
  const exact = groups.filter(g => g.slug.toLowerCase() === targetSlug || matchesProvider(g, activeSlug))
  const brand = !exact.length && targetSlug ? providerMark(targetSlug) : ''
  const own = exact.length ? exact : brand ? groups.filter(g => providerMark(g.slug) === brand) : []
  const windows = (list: typeof groups) => list.flatMap(group => {
    const account = group.windows.filter(w => !w.modelOnly)
    return (account.length ? account : group.windows).map(w => ({ group, w }))
  }).sort((a, b) => a.w.left - b.w.left)
  const current = windows(own)
  // While the selected plan is being looked up, avoid showing another plan as the Bot's.
  const waiting = limits.loading || !!(provider && isColdUsage(provider) && entry.warmTries < 3 && !limits.error)
  const readings = current.length || waiting || own.length ? current : windows(groups)
  const state = waiting ? 'Checking your plans…' : limits.error || own[0]?.status || 'No limits reported'
  if (!open) return <>
    <h3>{resolvedBot.name}</h3>
    {groups.map((group, i) => <ProviderDetails key={i} group={group} mode="single" now={now} />)}
    {!groups.length && <p role="status">{state}</p>}
    <button className="secondary" disabled={limits.loading} onClick={limits.reload}>{uiText("Refresh limits")}</button>
  </>
  const size = favoriteSize(action)
  return (
    <button className="qa-limits" onClick={open}>
      <small>{resolvedBot.name}</small>
      {!readings.length && <strong>{state}</strong>}
      {readings.slice(0, capacity[size]).map(({ group, w }, i) => {
        const reading = allowance(w.left, group.precision, direction)
        return (
          <span key={i} data-tone={tone(group, w.left)}>
            <small>{[group.name, group.account, w.label].filter(Boolean).join(' · ')}</small>
            <strong>{reading.text}</strong>
            <progress value={reading.fill} max={100} aria-hidden="true" />
            {w.resetsAt != null && <small>{uiText("Resets")} {reset.format(w.resetsAt)}</small>}
          </span>
        )
      })}
    </button>
  )
}
