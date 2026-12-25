import { planLeft, spentLine } from './allowance'
import type {
  ModelOptionProvider,
  PlanGauge,
  ProviderUsage,
  ProviderUsageWindow,
  SessionAccountUsage,
  SessionStats,
  UsageModel,
} from '../../vendor/hermes/gateway-contract.generated'
import { rateWindows } from './rateWindows'

type Window = {
  label: string
  left: number
  resetsAt?: number
  modelOnly?: boolean
  stale?: boolean
  expiresAt?: number
  detail?: string
  usedDetail?: string
}
type Note = { label: string; resetsAt?: number; expiresAt?: number }
export type ProviderLimits = {
  slug: string
  name: string
  account?: string
  pooled?: boolean
  windows: Window[]
  notes: Note[]
  status?: string
  balance?: string
  shares: { model: string; percent: number }[]
  precision: number
  warn: number
  danger: number
}

// Added by HQ, never sent by Hermes: the last reading of a row Hermes answered without one.
export type SeenUsage = { windows: ProviderUsageWindow[]; at: number; until: number }
export type SeenRow = ModelOptionProvider & { seen?: Record<string, SeenUsage> }

// `usage_note` comes from the HQ add-on on the gateway (hermes-hq-push 0.9.111).
const usageNotes: Record<string, string> = {
  after_reply: 'Shows after the next reply',
  rejected: 'Key or sign-in rejected',
  throttled: 'Provider is limiting usage checks',
  unreachable: 'Couldn’t reach this provider',
  failed: 'Couldn’t read limits',
  unsupported: 'Doesn’t report limits',
}
// One of several logins has no place for a dated reading in Hermes's own row. The same add-on sends it beside the row.
export function seenFromGateway(value: unknown): Record<string, SeenUsage> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const seen: [string, SeenUsage][] = []
  for (const [id, entry] of Object.entries(value).slice(0, 64)) {
    const at = reset(entry?.as_of), until = reset(entry?.expires_at)
    if (id && at != null && until != null && Array.isArray(entry.windows))
      seen.push([id, { windows: entry.windows, at, until }])
  }
  return seen.length ? Object.fromEntries(seen) : undefined
}

export function usageNote(row: ModelOptionProvider) {
  const note = (row as { usage_note?: unknown }).usage_note
  return typeof note === 'string' && Object.hasOwn(usageNotes, note) ? note : undefined
}

// Catalog labels can come from custom integrations. Never use a credential ID,
// endpoint, or raw error message as the fallback for a missing display name.
function label(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 256 ||
    /[?=\\\r\n]|:\/\/|\b(?:sk-|bearer\s|ghp_|AIza)/i.test(value)
  )
    return ''
  return value.trim()
}
const list = <T>(items?: T[] | null) => (Array.isArray(items) ? items.filter(Boolean) : [])
const percent = (n: number) => Math.min(100, Math.max(0, n))
function reset(value?: string | number | null) {
  const time = typeof value === 'string' ? Date.parse(value) : value
  return time != null && Number.isFinite(new Date(time).getTime()) ? time : undefined
}

export function activePlanWindows(groups: ProviderLimits[], now: number) {
  return groups.flatMap((group) => {
    const windows = group.windows.filter((w) => !w.resetsAt || w.resetsAt > now)
    if (windows.length) return [{ ...group, windows }]
    return !group.windows.length && group.notes.length ? [group] : []
  })
}

const nousSlugs = new Set(['nous', 'nous-portal'])
const warmableSubscriptions = new Set([
  'nous',
  'nous-portal',
  'openai-codex',
  'codex',
  'opencode-go',
  'copilot',
  'github-copilot',
  'copilot-acp',
  'minimax',
  'minimax-oauth',
  'minimax-cn',
  'minimax-coding',
  'minimax-coding-plan',
  'zai',
  'glm',
  'zhipu',
  'kimi',
  'moonshot',
  'kimi-coding',
  'kimi-coding-cn',
  'qwen-oauth',
  'xai-oauth',
  'google-ai-ultra',
  'google-account',
  'solstice',
  'cursor',
])

export function isNousSlug(slug?: string | null) {
  return !!slug && nousSlugs.has(slug.trim().toLowerCase())
}

function claudeSubscription(row: ModelOptionProvider) {
  return !row.is_user_defined && ['anthropic', 'claude', 'claude-code', 'claude-subscription',
    'claude-subscription-directsdk-experimental'].includes(row.slug.toLowerCase())
}

// A missing Claude reading may mean a throttled request. Leave another
// attempt to the next ordinary refresh. API keys may have no quota at all.
export function canWarmUsage(row: ModelOptionProvider) {
  // The add-on already said why there is no reading. Asking again in a second won't change it.
  if (usageNote(row)) return false
  if (row.authenticated === false || row.is_user_defined || onDemand(row) || row.usage?.unavailable ||
      row.usage?.last_known || row.limit?.scope === 'account')
    return false
  return warmableSubscriptions.has(row.slug.toLowerCase())
}

export function isColdUsage(row: ModelOptionProvider) {
  if (!canWarmUsage(row)) return false
  if (row.plan_usage?.paused_reason || list(row.plan_usage?.gauges).length) return false
  const accounts = list(row.usage?.accounts)
  if (accounts.length)
    return accounts.some((a) => a.state === 'unknown' && !list(a.windows).length)
  // Pay-as-you-go Nous accounts report `{ windows: [] }` and load credits from `usage.bars`.
  if (isNousSlug(row.slug)) return !row.usage || row.free_tier_pending === true
  return !list(row.usage?.windows).length
}

// Hermes answers from its cache and reads accounts one after another. Follow
// up a few times only: a provider without a usage API never reports back.
export const pendingDelays = [2000, 3000, 5000, 8000, 13000]
export const usagePending = (row: ModelOptionProvider) =>
  row.usage_pending === true && !usageNote(row) && row.authenticated !== false && !row.usage?.accounts?.length
export function pendingDelay(rows: ModelOptionProvider[], tries: number) {
  return rows.some(usagePending) ? pendingDelays[tries] : undefined
}

export function onDemand(row: ModelOptionProvider) {
  const mode = (row as { fetch_mode?: unknown }).fetch_mode ??
    (row.usage as { fetch_mode?: unknown } | null | undefined)?.fetch_mode
  return (
    row.authenticated !== false &&
    !row.is_user_defined &&
    !row.usage?.accounts?.length &&
    (row.usage?.on_demand === true || mode === 'on_demand')
  )
}

function windows(items: ProviderUsageWindow[] | undefined, now: number, summary?: string | null): Window[] {
  return list(items).flatMap((w, i) => {
    const resetsAt = reset(w.resets_at)
    if (!Number.isFinite(w.used_percent) || (resetsAt != null && resetsAt <= now)) return []
    return [
      {
        label: (!i && label(summary)) || label(w.label) || 'Allowance',
        left: 100 - percent(w.used_percent),
        modelOnly: w.scope === 'model',
        resetsAt,
      },
    ]
  })
}

export function poolAllowance(rows: ModelOptionProvider[], provider: string, id: string) {
  if (!id) return
  const accounts = rows.find(row => row.slug === provider)?.usage?.accounts
  const account = accounts?.find(row => row.id === id)
  if (!account || account.state === 'unavailable') return
  const active = windows(account.windows, Date.now()).filter(w => !w.modelOnly)
  if (active.length) return Math.min(...active.map(w => w.left))
}

const planLabels = new Map([
  ['day', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
  ['top_tier', 'Large models'],
])

function base(row: ModelOptionProvider, usage?: ProviderUsage | null): ProviderLimits {
  // Default to amber at 30% left and red at 10%, unless the provider
  // publishes its own thresholds in percent used.
  const warn = usage?.warn_used_percent ?? 70
  const danger = usage?.danger_used_percent ?? 90
  const valid =
    Number.isFinite(warn) && Number.isFinite(danger) && warn >= 0 && warn <= danger && danger <= 100
  return {
    slug: row.slug,
    name: label(row.name) || label(row.slug) || 'Provider',
    windows: [],
    notes: [],
    shares: [],
    precision:
      usage?.precision === 1 || (usage?.precision == null && usage?.display_mode === 'persistent') ? 1 : 0,
    warn: valid ? warn : 70,
    danger: valid ? danger : 90,
  }
}

function addBalance(group: ProviderLimits, bars: UsageModel, now: number) {
  const resetsAt = reset(bars.renews_at)
  const expired = resetsAt != null && resetsAt <= now
  const plan = !expired && bars.plan_bar
  const remaining = expired
    ? ''
    : label(bars.plan_bar?.remaining_display || bars.subscription_remaining_display)
  const topup = label(bars.topup_bar?.remaining_display || bars.topup_remaining_display)
  group.balance = (!expired && label(bars.total_spendable_display)) || remaining || topup
  const left = plan ? planLeft(plan) : undefined
  if (plan && left != null) {
    group.windows.push({
      label: label(bars.plan_name) || 'Plan allowance',
      left: 100 * left,
      usedDetail: remaining && spentLine(left, label(plan.spent_display), label(plan.total_display)),
      resetsAt,
      detail:
        remaining &&
        remaining + (label(plan.total_display) ? ' of ' + label(plan.total_display) : '') + ' left',
    })
  } else if (remaining) group.notes.push({ label: remaining + ' plan credits left' })
  // A top-up has no cap. Its fill_fraction is always 1, even at a low balance.
  if (topup) group.notes.push({ label: topup + ' top-up credits left' })
  if (group.balance && !remaining && !topup) group.notes.push({ label: group.balance + ' available' })
}

function spanText(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return Math.floor(hours / 24) + 'd' + (hours % 24 ? ' ' + (hours % 24) + 'h' : '')
  if (hours) return hours + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '')
  return minutes + 'm'
}

function ageText(ms: number) {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return 'just now'
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return Math.floor(hours / 24) + 'd ago'
  if (hours) return hours + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '') + ' ago'
  return minutes + 'm ago'
}

export function matchesProvider(row: Pick<ModelOptionProvider, 'slug' | 'aliases'>, slug: string) {
  const target = slug.trim().toLowerCase()
  if (!target) return false
  return row.slug.toLowerCase() === target || list(row.aliases).some((a) => a.toLowerCase() === target)
}

// Hermes only puts capped keys in usage.windows. Its session report also
// includes prepaid credits and spending, as CLI lines alongside other text.
export function openRouterUsage(report: SessionAccountUsage) {
  if (report?.nous_route !== false || !Array.isArray(report.lines)) return
  const lines = report.lines.filter((line) => typeof line === 'string' && line.length <= 256)
  const providers = lines.filter((line) => /^Provider:/i.test(line))
  if (providers.length !== 1 || !/^Provider: openrouter$/i.test(providers[0])) return
  const money = '-?\\$(?:\\d{1,15}|\\d{1,3}(?:,\\d{3}){1,4})\\.\\d{2}'
  const balance = lines
    .find((line) => new RegExp(`^Credits balance: (?:${money}|unlimited)$`, 'i').test(line))
    ?.slice('Credits balance: '.length)
  const spend = lines
    .find((line) =>
      new RegExp(`^API key usage: ${money} total(?: • ${money} (?:today|this week|this month)){0,3}$`).test(line),
    )
    ?.slice('API key usage: '.length)
    .replace(' total', ' spent on this key')
  if (balance || spend) return { balance, spend }
}

export function openRouterRow(rows: ModelOptionProvider[], current: string) {
  const matches = rows.filter((row) => row.slug === 'openrouter')
  const row = matches[0]
  if (
    matches.length === 1 &&
    matchesProvider(row, current) &&
    row.authenticated !== false &&
    !row.is_user_defined &&
    !row.usage?.accounts?.length
  ) return row
}

export function providerLimits({
  providers,
  current,
  demand,
  bars,
  openRouter,
  stats,
  gauge,
  explain,
  now,
}: {
  providers?: ModelOptionProvider[]
  current: string
  demand?: ModelOptionProvider[]
  bars?: UsageModel
  openRouter?: ReturnType<typeof openRouterUsage>
  stats?: Pick<SessionStats, 'provider' | 'rate_limit' | 'plan_gauge'>
  gauge?: PlanGauge | null
  // Also name providers that never report limits. Only the full list in Settings has room for them.
  explain?: boolean
  now: number
}): ProviderLimits[] {
  const catalog = list(providers).filter((p) => label(p.slug))
  const rows = catalog.filter((p) => p.authenticated !== false)
  const rate = rateWindows(stats, now)
  const fallback = stats?.plan_gauge ?? gauge
  if ((fallback || bars?.available) && !catalog.some((p) => isNousSlug(p.slug)))
    rows.push({ slug: 'nous', name: 'Nous' })
  if (rate && !catalog.some((p) => matchesProvider(p, rate.provider)) && !rows.some((p) => matchesProvider(p, rate.provider)))
    rows.push({ slug: rate.provider, name: rate.provider })
  const route = (slug: string) =>
    rows.find((p) => p.slug.toLowerCase() === slug.trim().toLowerCase()) ??
    rows.find((p) => matchesProvider(p, slug))
  const active = route(current) ?? rows.find((p) => p.is_current)
  const router = openRouter && openRouterRow(catalog, current)
  const rateRow = rate && route(rate.provider)
  rows.sort((a, b) => Number(b === active) - Number(a === active))

  const result: ProviderLimits[] = []
  const reasons = new Set<ProviderLimits>()
  for (const row of rows) {
    let usage = row.usage
    if (onDemand(row) && demand) {
      const extra = demand.find(
        (p) =>
          p?.slug === row.slug &&
          p.authenticated !== false &&
          !p.is_user_defined &&
          !p.usage?.accounts?.length,
      )?.usage
      usage = { ...usage, windows: [], model_shares: [], ...(extra ?? { unavailable: true }) }
    }
    const group = base(row, usage)
    const note = usageNote(row)
    const seen = (row as SeenRow).seen
    // A dated reading, never a live one. It carries its age and drops out at its reset.
    const recall = (into: ProviderLimits, last?: SeenUsage) => {
      if (!last || last.until <= now) return false
      into.windows = windows(last.windows, now, usage?.summary_label).map((w) => ({
        ...w,
        stale: true,
        expiresAt: Math.min(w.resetsAt ?? Infinity, last.until),
      }))
      if (into.windows.length) into.notes.push({ label: 'Last read ' + ageText(now - last.at), expiresAt: last.until })
      return !!into.windows.length
    }
    const plan = row.plan_usage
    const accounts = list(usage?.accounts)
    const limit = row.limit
    if (limit?.scope === 'account') {
      const resetsAt = reset(limit.resets_at)
      if (resetsAt == null || resetsAt > now) {
        group.status = 'Rate limited'
        group.notes.push({ label: group.status, resetsAt })
      }
    } else if (limit?.scope === 'models') {
      for (const [model, date] of Object.entries(limit.models ?? {})) {
        const resetsAt = reset(date)
        if (label(model) && (resetsAt == null || resetsAt > now))
          group.notes.push({ label: label(model) + ' rate limited', resetsAt })
      }
      if (group.notes.length)
        group.status = group.notes.length === 1 ? '1 model limited' : group.notes.length + ' models limited'
    }

    if (plan?.paused_reason) {
      group.status = 'Paused'
      group.notes.push({ label: 'Included usage paused' })
    } else if (list(plan?.gauges).length) {
      // These can also appear as legacy usage.windows. Draw the richer set only once.
      for (const g of list(plan?.gauges)) {
        const resetsAt = reset(g.resets_at_ms)
        if (!Number.isFinite(g.left_fraction) || (resetsAt != null && resetsAt <= now)) continue
        group.windows.push({
          label: planLabels.get(g.label) || label(g.title) || label(g.label) || 'Allowance',
          left: percent(100 * g.left_fraction),
          modelOnly: g.scope === 'top_tier' || g.label === 'top_tier',
          resetsAt,
        })
      }
      if (plan?.credits_pay && group.windows.some((w) => w.left === 0))
        group.notes.push({ label: 'Extra usage draws on credits' })
    } else if (accounts.length) {
      // A pool's entries have independent quotas. Never average them or use a legacy global window.
      for (const [i, account] of accounts.entries()) {
        const login = base(row, usage)
        login.account = label(account.label) || 'Account ' + (i + 1)
        login.pooled = true
        if (account.state === 'ready' || account.state === 'limited')
          login.windows = windows(account.windows, now)
        const resetsAt = reset(account.resets_at)
        if (account.state === 'limited' && (resetsAt == null || resetsAt > now)) {
          login.status = 'Rate limited'
          login.notes.push({ label: login.status, resetsAt })
        } else if (!login.windows.length && !(account.state === 'unknown' && recall(login, seen?.[account.id]))) {
          login.status = account.state === 'unavailable' ? 'Signed out'
            : account.state === 'unknown' && claudeSubscription(row) ? 'Limits unavailable' : 'Not reported'
          login.notes.push({ label: login.status })
        }
        result.push(login)
      }
    } else if (usagePending(row) && !usage?.last_known && !list(usage?.windows).length) {
      // A number already on screen stays while Hermes reads it again.
      if (!recall(group, seen?.[''])) {
        group.status ??= 'Checking limits…'
        group.notes.push({ label: 'Checking limits…' })
      }
    } else {
      group.windows = usage?.unavailable ? [] : windows(usage?.windows, now, usage?.summary_label)
      if (!group.windows.length && usage?.last_known) {
        const last = usage.last_known
        const asOf = reset(last.as_of)
        const expiresAt = reset(last.expires_at)
        const retryAt = reset(last.retry_at)
        if (asOf != null && expiresAt != null && expiresAt > now) {
          const dated = windows(last.windows, now, usage.summary_label).map((w) => ({
            ...w,
            stale: true,
            expiresAt: w.resetsAt != null ? Math.min(w.resetsAt, expiresAt) : expiresAt,
          }))
          if (dated.length) {
            group.windows = dated
            const why = note === 'after_reply' ? 'updates with the next reply'
              : last.reason === 'throttled' ? 'refresh throttled' : 'refresh failed'
            const retry = retryAt != null && retryAt > now ? ' · retry in ' + spanText(retryAt - now) : ''
            group.notes.push({
              label: 'Last read ' + ageText(now - asOf) + ' · ' + why + retry,
              expiresAt,
            })
          }
        }
      }
      if (!group.windows.length && !usage?.unavailable) recall(group, seen?.[''])
      if (!group.windows.length && usage?.unavailable && usage.show_unavailable !== false) {
        group.status ??= 'Unavailable'
        group.notes.push({ label: 'Usage temporarily unavailable' })
      }
      if (group.windows.some((w) => w.left < 100 && !w.stale))
        group.shares = list(usage?.model_shares).flatMap((s) =>
          label(s.model_id) && Number.isFinite(s.percent) && s.percent > 0 && s.percent <= 100
            ? [{ model: label(s.model_id), percent: s.percent }]
            : [],
        )
    }
    if (
      isNousSlug(row.slug) &&
      !row.is_user_defined &&
      !group.windows.length &&
      !plan?.paused_reason &&
      !accounts.length
    ) {
      const resetsAt = reset(fallback?.resets_at_ms)
      if (fallback && Number.isFinite(fallback.used_bp) && (resetsAt == null || resetsAt > now))
        group.windows.push({
          label: planLabels.get(fallback.id) || label(fallback.label) || 'Allowance',
          left: 100 - percent(fallback.used_bp / 100),
          modelOnly: fallback.id === 'top_tier',
          resetsAt,
        })
      else if (bars?.available) addBalance(group, bars, now)
    }
    if (openRouter && row === router) {
      group.balance = openRouter.balance
      if (group.balance) group.notes.push({ label: group.balance + ' credits left' })
      if (openRouter.spend) group.notes.push({ label: openRouter.spend })
    }
    if (rate && row === rateRow) {
      for (const bucket of rate.windows) {
        if (bucket.left == null) {
          // Some APIs report a limit without a reliable remaining count.
          group.notes.push({
            label: bucket.label + ' limit · ' + bucket.limit.toLocaleString(),
            resetsAt: bucket.resetsAt,
            expiresAt: bucket.expiresAt,
          })
          continue
        }
        group.windows.push({
          label: bucket.label,
          left: bucket.left,
          resetsAt: bucket.resetsAt,
          expiresAt: bucket.expiresAt,
          usedDetail: (bucket.limit - bucket.remaining).toLocaleString() + ' of ' + bucket.limit.toLocaleString() + ' used',
          detail: bucket.remaining.toLocaleString() + ' of ' + bucket.limit.toLocaleString() + ' left',
        })
      }
      if (!group.windows.length && !group.balance) group.status ??= 'Rate limits'
    }
    if (
      row.authenticated === true && claudeSubscription(row) && !onDemand(row) &&
      !accounts.length && !usage?.unavailable && usage?.show_unavailable !== false && !usage?.last_known && !plan &&
      !group.windows.length && !group.notes.length
    ) {
      group.status = 'Limits unavailable'
      if (note) group.status = usageNotes[note]
      group.notes.push({ label: group.status })
      // An API key or an add-on too old to read replies looks the same from here. Only the full list has room to say so.
      if (!note && explain) group.notes.push({ label: 'If this stays, update the Hermes HQ add-on on this gateway' })
    } else if (note && (note !== 'unsupported' || explain) && !accounts.length && !group.windows.length && !group.notes.length) {
      group.status = usageNotes[note]
      group.notes.push({ label: group.status })
      reasons.add(group)
    }
    if (group.windows.length || group.notes.length) result.push(group)
  }
  // A provider with only a reason to give never pushes a real reading out of the rail. The current one stays first.
  const quiet = (g: ProviderLimits) => reasons.has(g) && g.slug !== active?.slug
  return reasons.size ? [...result.filter((g) => !quiet(g)), ...result.filter(quiet)] : result
}

// A model-specific cap must not make an entire subscription look depleted.
export function primaryWindow(group: ProviderLimits) {
  const live = group.windows.filter((w) => !w.modelOnly && !w.expiresAt)
  const dated = live.length ? live : group.windows.filter((w) => !w.modelOnly && w.stale)
  return (dated.length ? dated : group.windows).reduce<Window | undefined>(
    (best, w) => (!best || w.left < best.left ? w : best),
    undefined,
  )
}
