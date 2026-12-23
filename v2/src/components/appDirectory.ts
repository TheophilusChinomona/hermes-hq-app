import type {
  ConnectorCatalogRow,
  ConnectorRow,
  McpCatalogEntry,
  McpServerRuntimeRow,
} from '../../vendor/hermes/gateway-contract.generated'
import type { Toolkit } from '../../electron/composioApi'
import names from '../shared/composioDirectory.json'
import { uiText } from '../shared/localization'
import { searchText } from '../shared/searchText'

/* One list for every way an app can connect. People pick an app, and HQ picks the
   method: an app that is already connected keeps its method, then the one built into
   Hermes, then the gateway's own server catalog, then Composio. */
export type AppSource = 'nous' | 'hermes' | 'composio'
export type AppState = 'connected' | 'attention' | 'pending' | 'off' | 'available'
export type AppEntry = {
  /** The same for every method, so one app never appears twice. */
  id: string
  source: AppSource
  /** The name the chosen method uses for this app. */
  slug: string
  name: string
  description: string
  category: string
  state: AppState
  issue?: string
  /** The signed-in account, when the service reports one. */
  account?: string
  /** Connecting needs the one-time Composio key first. */
  setup?: boolean
}
const index: Record<string, string> = names
export const appId = (slug: string) =>
  slug
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/mcp$/, '')
// "notion" and "notion_mcp" are one app. The plain listing gives it its name.
const directory = new Map(
  Object.keys(index).sort((a, b) => Number(/mcp$/.test(b)) - Number(/mcp$/.test(a))).map((slug) => [appId(slug), slug]),
)

const featured = new Map([
  ['gmail', 'Search mail and draft replies'],
  ['googlecalendar', 'Plan meetings and check availability'],
  ['googledrive', 'Find files and shared folders'],
  ['notion', 'Search pages and organize notes'],
  ['github', 'Review issues and pull requests'],
  ['slack', 'Find messages and follow channels'],
  ['linear', 'Track issues and projects'],
  ['dropbox', 'Browse and share files'],
  ['todoist', 'Add and check off tasks'],
  ['stripe', 'Look up payments and customers'],
  ['airtable', 'Read and update your bases'],
  ['outlook', 'Search mail and plan your week'],
  ['googledocs', 'Read, write and edit documents'],
  ['figma', 'Look through designs and comments'],
  ['asana', 'Follow projects and tasks'],
  ['hubspot', 'Look up contacts and deals'],
])
export const popularCount = 8

const examples = new Map<string, string[]>([
  ['gmail', ['Summarize my unread email from today', 'Draft a reply to the latest message from my accountant']],
  ['googlecalendar', ['What’s on my calendar tomorrow?', 'Find a free hour for a meeting this week']],
  ['googledrive', ['Find the latest version of our budget sheet', 'Summarize the files shared with me this week']],
  ['notion', ['Find my notes about the product launch', 'Make a page with my tasks for this week']],
  ['github', ['What pull requests are waiting for my review?', 'Summarize the newest issues in my repositories']],
  ['slack', ['Catch me up on what I missed today', 'Find the messages where someone asked me a question']],
  ['linear', ['What issues are assigned to me?', 'Summarize what changed in this cycle']],
  ['dropbox', ['Find the file I edited most recently', 'List the folders I share with other people']],
  ['todoist', ['What do I need to do today?', 'Add “book a dentist appointment” to my tasks']],
  ['stripe', ['How did this week’s payments compare with last week?', 'Show me any failed payments from today']],
  ['airtable', ['List my bases and what each one is for', 'Find the records that changed this week']],
  ['outlook', ['Summarize my unread email from today', 'What’s on my calendar tomorrow?']],
])
export const tryPrompts = (app: AppEntry) =>
  examples.get(app.id) ?? [uiText('What can you help me do with %@?').replace('%@', () => app.name)]

const issues: Record<string, string> = {
  expired: 'Sign-in expired',
  revoked: 'Access was removed',
  inactive: 'Account inactive',
  failed: 'Connection failed',
}
function nousEntry(row: ConnectorCatalogRow, account: ConnectorRow | undefined, label = ''): AppEntry {
  const status = account?.connection_status ?? ''
  const issue = account && account.enabled !== false ? issues[status] : undefined
  return {
    id: appId(row.slug),
    source: 'nous',
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    issue,
    account: label,
    state:
      account?.enabled === false
        ? 'off'
        : issue
          ? 'attention'
          : status === 'pending'
            ? 'pending'
            : account?.connected
              ? 'connected'
              : 'available',
  }
}
const title = (slug: string) =>
  slug
    .split(/[-_\s]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
export const appName = (slug: string) => {
  const known = directory.get(appId(slug))
  return known ? index[known] : title(slug)
}
function hermesEntry(row: McpCatalogEntry, server: McpServerRuntimeRow | undefined): AppEntry | undefined {
  const installed = row.installed || !!server
  // Servers that run a command or ask for keys are set up in the Bot's settings, not with one click.
  if (!installed && (!/http|sse/i.test(row.transport) || row.requires?.length)) return
  const id = appId(row.connector_slug || row.name)
  const known = directory.get(id)
  const issue = server?.needs_auth ? 'Sign in to finish' : server?.status === 'failed' ? 'Connection failed' : undefined
  return {
    id,
    source: 'hermes',
    slug: row.name,
    name: known ? index[known] : title(row.name),
    description: row.description,
    category: '',
    issue,
    state: !installed ? 'available' : server?.disabled ? 'off' : issue ? 'attention' : 'connected',
  }
}
function composioEntry(slug: string, linked: Toolkit | undefined, ready: boolean): AppEntry {
  const id = appId(slug)
  const issue = linked && linked.status !== 'ACTIVE' ? issues[linked.status.toLowerCase()] : undefined
  return {
    id,
    source: 'composio',
    slug,
    name: linked?.name || index[slug] || slug,
    description: linked?.description || '',
    category: '',
    issue,
    setup: !ready,
    state: !linked ? 'available' : issue ? 'attention' : 'connected',
  }
}
export type AppData = {
  catalog?: ConnectorCatalogRow[]
  accounts?: ConnectorRow[]
  /** False when this gateway has no Nous sign-in. Undefined while that is still loading. */
  nousReady?: boolean
  labels?: Record<string, string>
  presets?: McpCatalogEntry[]
  servers?: McpServerRuntimeRow[]
  /** Apps already signed in through Composio. */
  linked?: Toolkit[]
  composioReady: boolean
}
const states: AppState[] = ['connected', 'attention', 'pending', 'off', 'available']
const sources: AppSource[] = ['nous', 'hermes', 'composio']
const rank = (app: AppEntry) => states.indexOf(app.state) * 10 + sources.indexOf(app.source)

export function mergeApps(data: AppData): AppEntry[] {
  const best = new Map<string, AppEntry>()
  const about = new Map<string, Pick<AppEntry, 'description' | 'category'>>()
  const add = (app?: AppEntry) => {
    if (!app?.id) return
    const known = about.get(app.id)
    about.set(app.id, {
      description: known?.description || app.description,
      category: known?.category || app.category,
    })
    const current = best.get(app.id)
    if (!current || rank(app) < rank(current)) best.set(app.id, app)
  }
  const accounts = new Map(data.accounts?.map((row) => [row.connector, row]))
  for (const row of data.catalog ?? []) {
    const app = nousEntry(row, accounts.get(row.slug), data.labels?.[row.slug])
    if (data.nousReady === false && app.state === 'available') about.set(app.id, app)
    else add(app)
  }
  const servers = new Map(data.servers?.map((row) => [row.name, row]))
  for (const row of data.presets ?? []) add(hermesEntry(row, servers.get(row.name)))
  // A sign-in that was started and never finished is not a connection.
  const linked = new Map(
    data.linked?.filter((row) => row.status === 'ACTIVE' || issues[row.status.toLowerCase()]).map((row) => [row.slug, row]),
  )
  for (const slug of new Set([...linked.keys(), ...Object.keys(index)]))
    add(composioEntry(slug, linked.get(slug), data.composioReady))
  return Array.from(best.values(), (app) => ({
    ...app,
    description: featured.get(app.id) || about.get(app.id)?.description || app.description,
    category: about.get(app.id)?.category || '',
  }))
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const sortApps = (apps: AppEntry[]) =>
  apps.toSorted((a, b) => byName.compare(a.name, b.name) || a.id.localeCompare(b.id))
export function popularApps(apps: AppEntry[]) {
  const rows = new Map(apps.filter((app) => app.state === 'available').map((app) => [app.id, app]))
  return [...featured.keys()].flatMap((id) => rows.get(id) ?? []).slice(0, popularCount)
}
/** Names first, so typing "git" lists GitHub before an app that only mentions it. */
export function searchApps(apps: AppEntry[], query: string) {
  const text = searchText(query.trim())
  if (!text) return apps
  const score = (app: AppEntry) => {
    const name = searchText(app.name)
    const place = name.startsWith(text)
      ? 0
      : name.split(/\s+/).some((word) => word.startsWith(text))
        ? 1
        : name.includes(text) || app.id.includes(text)
          ? 2
          : searchText(app.description + ' ' + app.category).includes(text)
            ? 3
            : 9
    if (place === 9) return
    // Prefer something the person already uses, then the well-known apps.
    return place * 10 + (app.state !== 'available' ? 0 : featured.has(app.id) ? 1 : 2)
  }
  return apps
    .flatMap((app) => {
      const value = score(app)
      return value === undefined ? [] : [{ app, value }]
    })
    .sort((a, b) => a.value - b.value || byName.compare(a.app.name, b.app.name))
    .map(({ app }) => app)
}

/** Composio's own sign-in links, as Bots write them in a reply. */
export function signInLinks(text: string) {
  const found = new Map<string, string>()
  const pattern = /(?:\[([^\]\n]*)\]\()?(https:\/\/connect\.composio\.dev\/link\/[\w-]+)/g
  for (const [, label = '', url] of text.matchAll(pattern)) if (!found.get(url)) found.set(url, label)
  const only = found.size === 1 ? text : ''
  return [...found].slice(0, 5).map(([url, label]) => ({ url, slug: appIn(label) ?? appIn(only) }))
}
// Only well-known names count, and only when a single one fits, so a card never names the wrong app.
function appIn(text: string) {
  const words = ' ' + searchText(text).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' '
  const hits = [...featured.keys()].filter((id) => words.includes(' ' + searchText(appName(id)) + ' '))
  return hits.length === 1 ? directory.get(hits[0]) : undefined
}
