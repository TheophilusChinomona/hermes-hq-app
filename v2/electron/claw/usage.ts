import { record } from '../../src/shared/identity'
import { at, label, parts, pick, rows, safe, text, type Data } from './fields'
import { row, screen, type Page } from './page'

const periods = [
  ['7d', 'Last 7 days', 7],
  ['30d', 'Last 30 days', 30],
  ['90d', 'Last 90 days', 90],
  ['1y', 'Last year', 365],
] as const
const amount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
const number = (value: unknown) => amount(value)?.toLocaleString() ?? '—'
const usd = (n: unknown) =>
  amount(n)?.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }) ??
  '—'
const usageAliases: Record<string, string> = {
  inputTokens: 'input',
  outputTokens: 'output',
  tokens: 'totalTokens',
  cost: 'totalCost',
}
const usageKeys = [
  'inputTokens',
  'input',
  'outputTokens',
  'output',
  'cacheRead',
  'cacheWrite',
  'tokens',
  'totalTokens',
  'cost',
  'totalCost',
  'messages',
  'toolCalls',
  'errors',
]
const activityKeys = new Set(['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens', 'messages', 'toolCalls', 'errors'])
function assignUsage(target: Data, source: Data, preserveExisting = false) {
  for (const key of usageKeys) {
    if (amount(source[key]) === undefined) continue
    const canonical = usageAliases[key] ?? key
    if (preserveExisting && activityKeys.has(canonical) && amount(target[canonical]) !== undefined) continue
    target[canonical] = source[key]
  }
  return target
}
const tokenCount = (d: Data) => {
  const parts = [d.input ?? d.inputTokens, d.output ?? d.outputTokens, d.cacheRead, d.cacheWrite].map(amount)
  return (
    amount(d.totalTokens ?? d.tokens) ??
    (parts.some((n) => n !== undefined) ? parts.reduce<number>((s, v) => s + (v ?? 0), 0) : undefined)
  )
}
function models(aggregates: Data) {
  const data = rows(aggregates.byModel)
  const merged = new Map<string, { tokens?: number; cost?: number; count?: number }>()
  for (const item of data.length ? data : rows(aggregates.modelDaily)) {
    const model = safe(label(item, 'model', 'modelId'), 160)
    if (!model) continue
    const key = parts(safe(item.provider, 160), model)
    const current = merged.get(key) ?? {}
    const totals = { ...item, ...record(item.totals) }
    const tokens = tokenCount(totals),
      cost = amount(totals.totalCost ?? totals.cost),
      count = amount(totals.count)
    if (tokens !== undefined) current.tokens = (current.tokens ?? 0) + tokens
    if (cost !== undefined) current.cost = (current.cost ?? 0) + cost
    if (count !== undefined) current.count = (current.count ?? 0) + count
    merged.set(key, current)
  }
  return [...merged].sort((a, b) => (b[1].tokens ?? 0) - (a[1].tokens ?? 0))
}
async function report(p: Page, range: string, all: boolean) {
  const [key, caption, days] = periods.find(([id]) => id === range) ?? periods[1]
  const scope = all ? { agentScope: 'all' } : { agentId: p.profile }
  const agent = all ? 'All agents' : '@' + p.profile
  p.group('Usage report', [
    row(
      caption,
      agent,
      p.link(
        'Change report',
        (v) => screen('Usage report', (next) => report(next, v.range, v.scope === 'all')),
        [
          pick(
            'range',
            'Period',
            periods.map(([k, t]) => [k, t]),
            key,
          ),
          pick(
            'scope',
            'Include',
            [
              ['current', '@' + p.profile],
              ['all', 'All agents'],
            ],
            all ? 'all' : 'current',
          ),
        ],
      ),
    ),
  ])
  let sessions: Data | undefined, cost: Data | undefined
  async function read(method: string, args: Data) {
    const data = await p.optional(method, { ...args, ...scope })
    if (!all && ((data?.agentId && data.agentId !== p.profile) || data?.agentScope === 'all'))
      throw Error('This report belongs to a different agent.')
    return data
  }
  await Promise.all([
    p.part('Session usage', async () => {
      sessions = await read('sessions.usage', { range: key, limit: 1000 })
    }),
    p.part('Cost', async () => {
      cost = await read('usage.cost', { days })
    }),
  ])
  if (!cost && !sessions) {
    p.group('Usage', [
      row('No usage report available', 'Check this gateway’s supported features and permissions.'),
    ])
    return
  }
  const totals = assignUsage(assignUsage({}, record(sessions?.totals)), record(cost?.totals))
  const aggregates = record(sessions?.aggregates)
  const count =
    aggregates.sessionCount ?? (Array.isArray(sessions?.sessions) ? sessions.sessions.length : undefined)
  const byDay = new Map<string, Data>()
  for (const [source, preserve] of [
    [rows(aggregates.daily), false],
    [rows(aggregates.costDaily), true],
    [rows(cost?.daily), true],
  ] as const) {
    for (const d of source) {
      const date = text(d.date)
      if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue
      const prev = byDay.get(date) ?? { date }
      byDay.set(date, assignUsage(prev, d, preserve))
    }
  }
  const series = [...byDay.values()].sort((a, b) => text(a.date).localeCompare(text(b.date)))
  const points = series.flatMap((d) => {
    const value = tokenCount(d)
    return value === undefined ? [] : [{ value, label: text(d.date) }]
  })
  p.group('Totals', [
    row('Tokens', number(tokenCount(totals))),
    row('Input and output', parts(number(totals.input ?? totals.inputTokens) + ' in', number(totals.output ?? totals.outputTokens) + ' out')),
    row('Cache', parts(number(totals.cacheRead) + ' read', number(totals.cacheWrite) + ' written')),
    row('Sessions', number(count)),
    row('Estimated cost', usd(totals.totalCost ?? totals.cost)),
    !cost && row('Based on session data', 'Cost reports are unavailable.'),
    !sessions && row('Based on cost data', 'Session details are unavailable.'),
  ])
  if (series.length)
    p.group('Daily usage', [
      points.length > 0 && { ...row('Tokens per day'), chart: { points, line: false } },
      {
        ...row('Daily totals'),
        table: {
          columns: ['Date', 'Tokens', 'Messages', 'Cost'],
          rows: series
            .slice()
            .reverse()
            .map((d) => [
              text(d.date),
              number(tokenCount(d)),
              number(d.messages),
              usd(d.totalCost ?? d.cost),
            ]),
        },
      },
    ])
  const byModel = models(aggregates)
  if (byModel.length)
    p.group('Models', [
      {
        ...row('By model'),
        table: {
          columns: ['Model', 'Tokens', 'Count', 'Cost'],
          rows: byModel.map(([name, v]) => [name, number(v.tokens), number(v.count), usd(v.cost)]),
        },
      },
    ])
  p.group(
    'Tools',
    rows(at(aggregates, 'tools', 'tools'))
      .slice(0, 12)
      .map((t) => row(text(t.name), number(t.count))),
  )
}
export async function usageReport(p: Page) {
  return report(p, '30d', false)
}
