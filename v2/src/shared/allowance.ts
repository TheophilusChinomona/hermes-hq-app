export type UsageDirection = 'left' | 'used'
export const usageBarsKey = 'hqn.usageBars'
export const usageDirection = (setting: unknown): UsageDirection => setting === 'used' ? 'used' : 'left'
export const usageTitle = (direction: UsageDirection) => direction === 'used' ? 'Allowance used' : 'Usage remaining'

// Inputs and fill are percentages. Keep the original reading for warnings, sorting and expiry.
export function allowance(left: number, precision: number, direction: UsageDirection) {
  const remaining = Math.max(0, Math.min(100, left))
  const fill = direction === 'left' ? remaining : 100 - remaining
  const scale = precision === 1 ? 10 : 1
  const rounded = Math.round(remaining * scale)
  const units = direction === 'left' ? rounded : 100 * scale - rounded
  const percent = units === 0 && fill > 0 ? (precision ? '<0.1%' : '<1%') :
    units === 100 * scale && fill < 100 ? (precision ? '>99.9%' : '>99%') :
    (units / scale).toFixed(precision === 1 ? 1 : 0) + '%'
  return { fill, percent, text: percent + ' ' + direction }
}

// Explicit percentages disambiguate gateways that return a spent fraction.
// Older HQ 2 responses with only fill_fraction report the remaining fraction.
export function planLeft(bar: {pct_used?: unknown; fill_fraction?: unknown}) {
  const used = bar.pct_used
  const value = typeof used === 'number' && Number.isFinite(used) ? 1 - used / 100 : bar.fill_fraction
  if (typeof value === 'number' && Number.isFinite(value)) return Math.min(1, Math.max(0, value))
}

export function spentLine(left: number, spent?: string, total?: string) {
  const amount = spent && total ? spent : allowance(left * 100, 0, 'used').percent
  return amount + (total ? ' of ' + total : '') + ' used'
}
