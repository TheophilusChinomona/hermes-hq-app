import { allowance, type UsageDirection } from './allowance'
import { uiText } from './localization'
import { primaryWindow, type ProviderLimits } from './usageLimits'

export type PickerUsage = { lines: string[]; accounts?: number }

function resetText(at: number, now: number) {
  const date = new Date(at)
  const soon = new Date(now).toDateString() === date.toDateString()
  return uiText('resets %@').replace('%@', () => soon
    ? date.toLocaleTimeString(undefined, { timeStyle: 'short' })
    : date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))
}

function line(group: ProviderLimits, now: number, direction: UsageDirection) {
  const window = primaryWindow(group)
  const wait = group.status === 'Rate limited' ? group.notes.find((n) => n.resetsAt)?.resetsAt : undefined
  const at = wait ?? window?.resetsAt
  const reading = group.status === 'Rate limited' ? uiText('Rate limited')
    : window ? allowance(window.left, group.precision, direction).text : group.status
  if (!reading) return ''
  return [group.account, reading, at && at > now && resetText(at, now)].filter(Boolean).join(' · ')
}

/** Quiet lines under one provider heading. Accounts keep their own reading:
 * their quotas are independent and never add up. */
export function pickerUsage(
  groups: ProviderLimits[], slug: string, now: number, direction: UsageDirection,
): PickerUsage {
  const mine = groups.filter((g) => g.slug === slug)
  // Above three, name one account that can take a message now.
  const shown = mine.length > 3 ? [mine.find((g) => !g.status && g.windows.length) ?? mine[0]] : mine
  return {
    lines: shown.map((g) => line(mine.length > 1 ? g : { ...g, account: undefined }, now, direction)).filter(Boolean),
    ...(mine.length > 3 ? { accounts: mine.length } : {}),
  }
}
