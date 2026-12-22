// A card is data only. The host owns rendering, navigation and any live queries.
export type Tone = 'good' | 'bad' | 'neutral'
type Entry = { label: string; value: string; tone?: Tone }
export type EmailList = {
  kind: 'list'
  selection: 'email'
  mailbox: string
  items: (Entry & { id: string })[]
}
type Body =
  | { kind: 'metric' | 'trend'; value: string; change?: string; tone?: Tone; points?: number[] }
  | { kind: 'progress'; value: number; max: number; shape: 'bar' | 'ring' }
  | { kind: 'metrics' | 'list' | 'status'; items: Entry[] }
  | EmailList
  | { kind: 'chart'; points: number[]; labels?: string[]; style: 'bar' | 'line' }
  | { kind: 'text'; text: string }
export type Card = Body & { title: string; caption?: string }
export type TileUsage = {
  daily: { input: number; output: number }[]
  total: { input: number; output: number; sessions: number }
  days: number
}
export type LiveSource = 'usage' | 'jobs'
export type Dashboard = {
  cards: Card[]
  source?: string
  asOf?: string
  seconds: number
  live?: LiveSource
}
export const liveSources = { usage: 'Token usage', jobs: 'Scheduled jobs' }
// This identifier syncs the source only. Neither device sends readings or a local file path.
export function liveTileSource(path: string): LiveSource | undefined {
  return /^hq-live:\/\/(jobs|usage)\/[a-f0-9-]{36}\.tile\.json$/i.exec(path)?.[1].toLowerCase() as
    LiveSource | undefined
}
export const nativeFormats = {
  auto: 'Automatic',
  metric: 'Metric',
  trend: 'Trend',
  progress: 'Progress',
  metrics: 'Multiple metrics',
  chart: 'Chart',
  list: 'List',
  email: 'Email triage',
  status: 'Status',
  report: 'Full report',
  html: 'Custom HTML',
}
export type NativeFormat = keyof typeof nativeFormats

function invalid(): never {
  throw Error('Invalid tile data. Check the values and format, then refresh.')
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}
function words(v: unknown, limit = 120) {
  if (typeof v !== 'string' || !v.trim() || v.length > limit) invalid()
  return v.trim()
}
function number(v: unknown) {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e15) invalid()
  return v
}
function scalar(v: unknown) {
  return typeof v === 'number' ? String(number(v)) : words(v)
}
function tone(v: unknown) {
  if (v === undefined || v === 'good' || v === 'bad' || v === 'neutral') return v
  return invalid()
}
function array(v: unknown, max: number, min = 1) {
  if (!Array.isArray(v) || v.length < min || v.length > max) invalid()
  return v as unknown[]
}
// A mail provider's opaque ID or account address. Never derive these from row text.
function mailReference(value: unknown) {
  const ref = words(value, 512)
  if (ref !== value || !/^[a-zA-Z0-9._+@/=:-]+$/.test(ref) || /^@(?:file|image|folder|url):/i.test(ref))
    invalid()
  return ref
}

export function emailDraft(card: Card, ids: string[], action: 'trash' | 'file', folder: string) {
  if (!('selection' in card) || !ids.length || (action !== 'trash' && action !== 'file')) invalid()
  const selected = card.items.filter((item) => ids.includes(item.id)).map((item) => item.id)
  if (selected.length !== ids.length) invalid()
  const destination = action === 'file' ? words(folder, 120) : ''
  if (/[\p{Cc}\p{Cf}\u2028\u2029]|@(?:file|image|folder|url):/iu.test(destination))
    throw Error('Enter a single folder or label name.')
  // Sender names and subjects come from third parties. Keep them out of instructions.
  return [
    action === 'trash'
      ? 'Move the selected emails to Trash. Never permanently delete them.'
      : 'File the selected emails in the existing folder or label ' + JSON.stringify(destination) + '.',
    'Mailbox: ' + card.mailbox,
    'Message IDs: ' + JSON.stringify(selected),
    'Act only on these exact messages in this mailbox, never entire threads. If any ID, mailbox or destination is unclear, stop and ask me first.',
  ].join('\n')
}
function card(raw: unknown): Card {
  const v = object(raw)
  const base = {
    title: words(v.title, 80),
    caption: v.caption === undefined ? undefined : words(v.caption, 240),
  }
  const { kind } = v
  if (v.selection !== undefined) {
    if (kind !== 'list' || v.selection !== 'email') invalid()
    const mailbox = mailReference(v.mailbox)
    const items = array(v.items, 24, 0).map((item) => {
      const entry = object(item)
      const subject = entry.value
      const value =
        subject == null || (typeof subject === 'string' && !subject.trim())
          ? '(No subject)'
          : words(subject, 300)
      return { id: mailReference(entry.id), label: words(entry.label), value }
    })
    if (new Set(items.map((item) => item.id)).size !== items.length) invalid()
    return { ...base, kind, selection: 'email', mailbox, items }
  }
  switch (kind) {
    case 'metric':
    case 'trend':
      return {
        ...base,
        kind,
        value: scalar(v.value),
        tone: tone(v.tone),
        change: v.change === undefined ? undefined : scalar(v.change),
        points: kind === 'trend' || v.points !== undefined ? array(v.points, 120, 2).map(number) : undefined,
      }
    case 'progress': {
      const value = number(v.value),
        max = number(v.max)
      if (max <= 0 || value < 0 || (v.shape !== undefined && v.shape !== 'bar' && v.shape !== 'ring'))
        invalid()
      return { ...base, kind, value, max, shape: v.shape === 'ring' ? 'ring' : 'bar' }
    }
    case 'chart': {
      const points = array(v.points, 120, 2).map(number)
      const labels =
        v.labels === undefined
          ? undefined
          : array(v.labels, points.length, points.length).map((s) => words(s, 40))
      if (v.style !== undefined && v.style !== 'bar' && v.style !== 'line') invalid()
      return { ...base, kind, points, labels, style: v.style === 'line' ? 'line' : 'bar' }
    }
    case 'list':
    case 'status':
    case 'metrics':
      return {
        ...base,
        kind,
        items: array(v.items, kind === 'metrics' ? 6 : 24).map((item) => {
          const entry = object(item)
          return { label: words(entry.label), value: scalar(entry.value), tone: tone(entry.tone) }
        }),
      }
    case 'text':
      return { ...base, kind, text: words(v.text, 3000) }
    default:
      return invalid()
  }
}
export function parseDashboard(raw: string): Dashboard {
  if (raw.length > 64000) invalid()
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    invalid()
  }
  const v = object(input)
  const source = v.source === undefined ? undefined : words(v.source, 160)
  const asOf = v.asOf === undefined ? undefined : words(v.asOf, 48)
  if (asOf && !Number.isFinite(Date.parse(asOf))) invalid()
  const seconds = v.seconds === undefined ? 30 : number(v.seconds)
  if (seconds !== 0 && (!Number.isInteger(seconds) || seconds < 30 || seconds > 86400)) invalid()
  if (v.live !== undefined) {
    if (v.cards !== undefined || v.kind !== undefined || (v.live !== 'usage' && v.live !== 'jobs')) invalid()
    return { live: v.live, cards: [], seconds }
  }
  const cards = v.cards === undefined ? [card(v)] : array(v.cards, 12).map(card)
  return { cards, source, asOf, seconds }
}

// Only infer simple legacy data. Never convert an arbitrary script or display
// nested configuration as a dashboard.
export function legacyMetrics(value: unknown, title: string): Card | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const pairs = Object.entries(value)
  if (
    !pairs.length ||
    pairs.length > 6 ||
    pairs.some(([key, n]) => !key || key.length > 80 || typeof n !== 'number' || !Number.isFinite(n))
  )
    return
  const items = pairs.map(([label, n]) => ({ label, value: String(n) }))
  return items.length === 1
    ? { kind: 'metric', title: items[0].label, value: items[0].value }
    : { kind: 'metrics', title, items }
}
// Older self-contained tiles put their readings in #data and build the
// entire view in a script. Only use this face when the static view is empty.
// Never walk arbitrary config, reveal IDs, or interpret data as markup.
export function legacyTileFace(raw: string, title: string): Card | undefined {
  const blocks = [...raw.matchAll(/<script\b([^>]{0,2048})>([\s\S]*?)<\/script\s*>/gi)].filter(
    ([, attrs]) => /(?:^|\s)type\s*=\s*(?:"application\/json"|'application\/json'|application\/json)(?=\s|$)/i.test(attrs),
  )
  if (blocks.length !== 1 || blocks[0][2].length > 64000 ||
      !/(?:^|\s)id\s*=\s*(?:"data"|'data'|data)(?=\s|$)/i.test(blocks[0][1])) return
  try {
    const data = JSON.parse(blocks[0][2])
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    if (Array.isArray(data.points))
      return { kind: 'chart', title, points: array(data.points, 120, 2).map(number), style: 'line' }
    if (Array.isArray(data.items) && data.items.length) {
      const items = data.items.slice(0, 4).map((entry: unknown) => {
        const row = object(entry)
        return { label: words(row.label, 60), value: scalar(row.value) }
      })
      return { kind: 'list', title, items }
    }
    const values = Object.entries(data).filter(([key, value]) =>
      typeof value === 'number' && !/(?:id|key|token|secret|password|timestamp|updated|asOf|epoch)$/i.test(key),
    )
    const metrics = legacyMetrics(Object.fromEntries(values.slice(0, 6)), title)
    if (metrics?.kind === 'metric') return { ...metrics, title, caption: metrics.title }
    return metrics
  } catch {
    return
  }
}

export function dashboardFile(data: Dashboard, title: string) {
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const summary = data.cards
    .map((c) => '<h2>' + escape(c.title) + '</h2><p>' + escape(cardSummary(c)) + '</p>')
    .join('')
  const json = JSON.stringify(data.live ? { live: data.live, seconds: data.seconds } : data).replaceAll(
    '<',
    '\\u003c',
  )
  if (json.length > 64000) invalid()
  return (
    '<!doctype html><meta charset="utf-8"><title>' +
    escape(title) +
    '</title><script type="application/json" id="hq-tile">' +
    json +
    '</script>' +
    (summary || '<p>Open this live tile in HQ Bot.</p>')
  )
}
export function cardSummary(c: Card) {
  if ('selection' in c && !c.items.length) return 'No emails'
  if ('items' in c) return c.items.map((i) => i.label + ' ' + i.value).join(', ')
  if (c.kind === 'text') return c.text
  if (c.kind === 'progress') return c.value + ' / ' + c.max
  if (c.kind === 'chart')
    return c.points.map((n, i) => [c.labels?.[i], n].filter((x) => x != null).join(' ')).join(', ')
  return [c.value, c.change].filter(Boolean).join(' ')
}

export const emailInstructions =
  'Only for requested email lists, use kind "list", selection "email", mailbox (account address or ID), and 0–24 items with id (unique provider message ID, never a thread ID), label (sender, up to 120 characters) and value (subject, up to 300 characters). Use real IDs only. Creating or refreshing a tile must never modify mail.'

export function tileInstructions(format: NativeFormat) {
  if (format === 'html') return 'Use self-contained responsive HTML with no scripts or external resources.'
  const samples = {
    metric: '"value":"42","change":"↑ 6%","tone":"good"',
    trend: '"value":"42","points":[28,36,42],"change":"+6","tone":"good"',
    progress: '"value":7,"max":10,"shape":"ring"',
    metrics: '"items":[{"label":"Open","value":4},{"label":"Done","value":7}]',
    chart: '"points":[2,5,3],"labels":["Mon","Tue","Wed"],"style":"bar"',
    list: '"items":[{"label":"Review","value":"Today"}]',
    status: '"items":[{"label":"Build","value":"Passing","tone":"good"}]',
    text: '"text":"Brief summary"',
  }
  const multi = format === 'report' || format === 'auto'
  const examples = Object.entries(samples)
    .filter(([kind]) => multi || format === kind)
    .map(([kind, example]) => '{"kind":"' + kind + '","title":"Title",' + example + '}')
  if (multi || format === 'email')
    examples.push(
      '{"kind":"list","selection":"email","title":"Inbox","mailbox":"me@example.com","items":[{"id":"msg-42","label":"Studio","value":"Design review"}]}',
    )
  return [
    'Use HQ native tiles. If available use tiles_create or tiles_update for an existing managed tile. Otherwise write an HTML file containing <script type="application/json" id="hq-tile">{"seconds":30,"source":"Source name","cards":[...]}</script> and static HTML fallback. No executable scripts or remote resources.',
    format === 'report'
      ? 'Compose one report with up to 12 cards including narrative.'
      : format === 'auto'
        ? 'Choose the best card type. For a dashboard return separate files for up to 12 tiles.'
        : format === 'email'
          ? 'Use one selectable email list.'
          : 'Use one ' + format + ' card.',
    ...(multi || format === 'email' ? [emailInstructions] : []),
    'Card examples (use actual data, never invent values): ' + examples.join(' '),
    'Charts and trends require 2–120 numbers. Use at most 6 metrics or 24 list rows. Each card may have a caption. Use asOf for an ISO timestamp on the document.',
  ].join(' ')
}
