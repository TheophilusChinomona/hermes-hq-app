import { planLeft, spentLine } from '../src/shared/allowance'
import { record } from '../src/shared/identity'
import type { Hermes } from './gateway'

const text = (value: unknown) =>
  typeof value === 'string'
    ? value
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .trim()
        .slice(0, 128) || undefined
    : undefined
const fraction = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : undefined
const date = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 8640000000000000
    ? value
    : undefined
type Allowance = { name: string; detail: string; usedDetail?: string; left?: number; reset?: number }
function payment(value: unknown) {
  const card = record(value)
  const digits = text(card.last4) ?? (text(card.masked) ?? text(card.display))?.match(/(\d{4})$/)?.[1]
  if (!digits || !/^\d{4}$/.test(digits)) return
  const brand = text(card.brand)
  return (brand && /^[a-zA-Z -]{2,26}$/.test(brand) ? brand + ' ' : '') + '•••• ' + digits
}

// billing.state can contain processor identifiers and private payment details.
// Only the fields in this display projection cross the preload.
export function billingSummary(value: unknown) {
  const state = record(value)
  if (state.free_tier_account === true) return { status: 'free' as const, model: text(state.free_tier_model) }
  if (state.logged_in !== true)
    return {
      status: state.logged_in === false && !state.error ? ('signedOut' as const) : ('unavailable' as const),
    }
  const cap = record(state.monthly_cap),
    auto = record(state.auto_reload),
    usage = record(state.usage),
    window = record(state.plan_usage)
  const allowances: Allowance[] = []
  if (usage.available === true)
    for (const [name, item] of [
      ['Plan allowance', usage.plan_bar],
      ['Top-up', usage.topup_bar],
    ] as const) {
      const bar = record(item),
        remaining = text(bar.remaining_display),
        total = text(bar.total_display)
      if (!remaining) continue
      // A top-up without a cap is only a balance, even if its fill is reported as 1.
      const left = name === 'Top-up' && !total ? undefined : planLeft(bar)
      allowances.push({
        name,
        usedDetail: left == null ? undefined : spentLine(left, text(bar.spent_display), total),
        detail: remaining + (total ? ' of ' + total : '') + ' left',
        left,
      })
    }
  if (Array.isArray(window.gauges))
    for (const item of window.gauges.slice(0, 32)) {
      const gauge = record(item),
        left = fraction(gauge.left_fraction),
        name = text(gauge.title) ?? text(gauge.label)
      if (name && left !== undefined)
        allowances.push({
          name,
          left,
          usedDetail: spentLine(left),
          detail: Math.round(left * 100) + '% left',
          reset: date(gauge.resets_at_ms),
        })
    }
  const invoices = Array.isArray(state.invoices)
    ? state.invoices.slice(0, 30).flatMap((item) => {
        const row = record(item)
        const label = text(row.number) ?? text(row.date_display)
        const total = text(row.amount_display) ?? text(row.total_display)
        return label && total ? [{ label, total, status: text(row.status) }] : []
      })
    : []
  return {
    status: 'connected' as const,
    account: text(state.org_name),
    role: text(state.role),
    balance: text(state.balance_display),
    method: payment(state.card) ?? payment(state.payment_method),
    reload:
      auto.enabled === false
        ? 'Off'
        : auto.enabled === true
          ? [
              text(auto.reload_to_display) && 'To ' + text(auto.reload_to_display),
              text(auto.threshold_display) && 'below ' + text(auto.threshold_display),
            ]
              .filter(Boolean)
              .join(' ') || 'On'
          : undefined,
    spent: text(cap.spent_display),
    cap: text(cap.limit_display),
    plan: text(window.plan) ?? text(usage.plan_name),
    renews: text(usage.renews_display),
    available: text(usage.total_spendable_display),
    allowances,
    invoices,
  }
}
export async function billing(hermes: Hermes, profile: string) {
  const client = hermes.client(profile)
  try {
    const data = await client.request('billing.state', { profile }, 20000)
    if (client !== hermes.client(profile)) throw Error()
    return billingSummary(data)
  } catch {
    return { status: 'unavailable' as const }
  }
}
