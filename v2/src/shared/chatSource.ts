import { record, string } from './identity'
import { uiText } from './localization'

// Where a chat came from: the name, mark and color of its app. The iPhone uses the same table.
const names: Record<string, string> = {
  api_server: 'API',
  bluebubbles: 'iMessage',
  discord: 'Discord',
  email: 'Email',
  matrix: 'Matrix',
  mattermost: 'Mattermost',
  photon: 'Photon',
  qqbot: 'QQ',
  signal: 'Signal',
  slack: 'Slack',
  sms: 'SMS',
  telegram: 'Telegram',
  webhook: 'Webhook',
  weixin: 'WeChat',
  whatsapp: 'WhatsApp',
  yuanbao: 'Yuanbao',
  homeassistant: 'Home Assistant',
  wecom: 'WeCom',
  dingtalk: 'DingTalk',
  feishu: 'Feishu',
  acp: 'ACP',
  cli: 'CLI',
  codex: 'Codex',
  desktop: 'Desktop',
  gateway: 'Gateway',
  kanban: 'Kanban',
  local: 'Local',
  tui: 'TUI',
}
const messaging = new Set([
  'telegram',
  'discord',
  'slack',
  'mattermost',
  'matrix',
  'signal',
  'whatsapp',
  'bluebubbles',
  'photon',
  'homeassistant',
  'email',
  'sms',
  'webhook',
  'api_server',
  'weixin',
  'wecom',
  'qqbot',
  'yuanbao',
  'dingtalk',
  'feishu',
])
// A chat handed to one of these did not come from another app.
const local = new Set(['acp', 'cli', 'codex', 'desktop', 'gateway', 'kanban', 'local', 'oneshot', 'tui'])
const oneOff = 'oneshot',
  scheduled = 'cron'

export type SourceMark = { color: string } & (
  { brand: string } | { symbol: 'message' | 'link' | 'globe' | 'bolt' | 'clock' } | { letter: string }
)
const grey = '#71717a'
const marks: Record<string, SourceMark> = {
  telegram: { brand: 'telegram', color: '#26a5e4' },
  discord: { brand: 'discord', color: '#5865f2' },
  slack: { letter: 'S', color: '#4a154b' },
  mattermost: { brand: 'mattermost', color: '#0058cc' },
  // Matrix is black, so it follows the text color and stays visible in the dark appearance.
  matrix: { brand: 'matrix', color: 'var(--text)' },
  signal: { brand: 'signal', color: '#3a76f0' },
  whatsapp: { brand: 'whatsapp', color: '#25d366' },
  bluebubbles: { brand: 'bluebubbles', color: '#0bd318' },
  photon: { letter: 'P', color: '#6366f1' },
  homeassistant: { brand: 'homeassistant', color: '#18bcf2' },
  email: { brand: 'email', color: '#ea4335' },
  sms: { symbol: 'message', color: '#f43f5e' },
  webhook: { symbol: 'link', color: grey },
  api_server: { symbol: 'globe', color: '#64748b' },
  oneshot: { symbol: 'bolt', color: grey },
  cron: { symbol: 'clock', color: grey },
  weixin: { brand: 'weixin', color: '#07c160' },
  qqbot: { brand: 'qqbot', color: '#eb1923' },
  yuanbao: { brand: 'yuanbao', color: '#fb7299' },
}

export const sourceId = (source: unknown) => string(source).trim().toLowerCase()
export function sourceName(source: string) {
  const id = sourceId(source)
  if (id === oneOff) return uiText('One-off runs')
  if (id === scheduled) return uiText('Scheduled runs')
  return Object.hasOwn(names, id)
    ? names[id]
    : id
        .split(/[_-]/)
        .filter(Boolean)
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(' ')
}
export function sourceMark(source: string): SourceMark {
  const id = sourceId(source)
  return Object.hasOwn(marks, id) ? marks[id] : { letter: sourceName(id).slice(0, 1), color: grey }
}
/** The app a chat came from: its own messaging app, or where a finished handoff began. */
export function chatOriginApp(row: unknown) {
  const { source, handoff_platform, handoff_state } = record(row)
  const own = sourceId(source)
  if (messaging.has(own)) return own
  const from = sourceId(handoff_platform)
  return sourceId(handoff_state) === 'completed' && from && !local.has(from) ? from : undefined
}
/** Chats kept in Other apps: a messaging app's, and one-off or scheduled runs while those are shown. */
export const inOtherApps = (row: unknown) => {
  const id = sourceId(record(row).source)
  return messaging.has(id) || id === oneOff || id === scheduled
}

type Entry = { row: unknown; time: number; pinned?: boolean; waiting?: boolean; archived?: boolean }
export type AppSection<T> = { source: string; entries: T[] }
// The row speaks for the chats that are not pinned. The page lists every one.
export type OtherApps<T> = {
  sections: AppSection<T>[]
  sources: string[]
  total: number
  newest: number
  waiting: boolean
}

/** Splits the list. A pinned chat stays in Pinned, and the Other apps page lists it too. */
export function otherApps<T extends Entry>(entries: T[]): { rest: T[]; apps?: OtherApps<T> } {
  const outside = entries.filter(({ row }) => inOtherApps(row)),
    loose = outside.filter((entry) => !entry.pinned)
  if (!outside.length) return { rest: entries }
  const groups = new Map<string, T[]>()
  for (const entry of outside) {
    const id = sourceId(record(entry.row).source)
    groups.set(id, [...(groups.get(id) ?? []), entry])
  }
  const sections = [...groups]
    .map(([source, rows]) => ({ source, entries: rows.sort((a, b) => b.time - a.time) }))
    .sort((a, b) => b.entries[0].time - a.entries[0].time || (a.source < b.source ? -1 : 1))
  return {
    rest: entries.filter((entry) => entry.pinned || !inOtherApps(entry.row)),
    apps: {
      sections,
      sources: sections
        .filter(({ entries: rows }) => rows.some((entry) => !entry.pinned))
        .map(({ source }) => source),
      total: loose.length,
      newest: Math.max(0, ...loose.map((entry) => entry.time)),
      waiting: loose.some((entry) => entry.waiting),
    },
  }
}
/** "Telegram, Slack, Signal and 2 more". */
export function appNames(sources: string[]) {
  const all = sources.map(sourceName)
  return all.length <= 3
    ? all.join(', ')
    : all.slice(0, 3).join(', ') + ' ' + uiText('and %@ more').replace('%@', String(all.length - 3))
}
