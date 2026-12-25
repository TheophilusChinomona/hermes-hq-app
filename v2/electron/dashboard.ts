import { createHash } from 'node:crypto'
import type { GatewayHttp, HttpRequest } from './gatewayHttp'
import { validProfile } from './connection'
import { record, string } from '../src/shared/identity'
import type { InterfaceLanguage } from '../src/shared/localization'
import { themeCSS } from '../src/shared/pluginPages'
export type DashboardPage = {
  name: string
  label: string
  description: string
  entry: string
  css: string
  hasApi: boolean
  version: string
  revision: string
}
export type DashboardQuery = { profile: string } & (
  | { action: 'list' | 'rescan' }
  | ({ action: 'open'; name: string; revision: string } & Look & {
        bots?: PageBot[]
        canAsk?: boolean
        locale?: InterfaceLanguage
      })
  | ({ action: 'theme' } & Look)
)
type Look = { dark: boolean; theme?: Record<string, string> }
export type PageBot = { profile: string; name: string }
export type PageOptions = {
  css: string
  /** The Bots that have this page, named as the app names them. */
  bots: PageBot[]
  canAsk: boolean
  locale: InterfaceLanguage
  /** Shows the same page for another of those Bots. */
  show: (profile: string, look: { dark: boolean; css: string }) => Promise<void>
}
export type DashboardOps = { dashboardPages: [DashboardQuery, { pages: DashboardPage[] }] }
const named = (s: string) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(s)
const asset = (s: string) => s.length <= 512 && s.split('/').every(named)
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const label = (s: unknown) =>
  string(s)
    .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, 200)
export function dashboardRows(data: unknown, profile: string, owner: string): DashboardPage[] {
  if (!Array.isArray(data)) throw Error('The gateway did not return its plugin pages.')
  const result: DashboardPage[] = [],
    seen = new Set<string>()
  for (const value of data) {
    const row = record(value),
      tab = record(row.tab),
      name = string(row.name),
      entry = string(row.entry),
      css = string(row.css)
    if (
      !named(name) ||
      name === 'kanban' ||
      !asset(entry) ||
      !/\.m?js$/i.test(entry) ||
      (css && (!asset(css) || !css.endsWith('.css'))) ||
      !string(tab.path).trim() ||
      tab.hidden === true ||
      (tab.override != null && tab.override !== false) ||
      row.enabled === false
    )
      continue
    if (seen.has(name)) throw Error('There are conflicting plugin pages. Check the installed plugins.')
    seen.add(name)
    const page = {
      name,
      entry,
      css,
      label: label(row.label) || name,
      description: label(row.description),
      hasApi: row.has_api === true,
      version: label(row.version),
    }
    result.push({ ...page, revision: digest([profile, owner, page, tab.path, row.source]) })
  }
  return result.sort((a, b) => a.label.localeCompare(b.label))
}
export function dashboardManager(
  http: GatewayHttp,
  owner: (profile: string) => string | undefined,
  launch: (
    profile: string,
    page: DashboardPage,
    dark: boolean,
    current: () => boolean,
    options: PageOptions,
  ) => Promise<void>,
  restyle: (dark: boolean, css: string) => void = () => {},
) {
  const run = async (q: DashboardQuery): Promise<{ pages: DashboardPage[] }> => {
    const { profile } = q,
      id = owner(profile)
    if (!id || profile === 'all' || !validProfile(profile)) throw Error('Choose a connected Bot.')
    if (q.action === 'theme') {
      restyle(q.dark === true, themeCSS(q.theme))
      return { pages: [] }
    }
    const current = () => owner(profile) === id
    const base = { profile, includeDefaultProfile: true }
    if (q.action === 'rescan') await http({ ...base, path: '/api/dashboard/plugins/rescan' })
    if (!current()) throw Error('The Bot changed. Reopen plugin pages.')
    const r = await http({ ...base, path: '/api/dashboard/plugins' })
    if (!current()) throw Error('The Bot changed. Reopen plugin pages.')
    const pages = dashboardRows(r.items ?? r.plugins, profile, id)
    if (q.action === 'open') {
      const page = pages.find((p) => p.name === q.name && p.revision === q.revision)
      if (!page) throw Error('The plugin changed. Refresh its page before opening it.')
      const bots = (Array.isArray(q.bots) ? q.bots : [])
        .slice(0, 200)
        .map(record)
        .flatMap((bot) => {
          const profile = string(bot.profile)
          return validProfile(profile) && profile !== 'all' && owner(profile)
            ? [{ profile, name: label(bot.name) || '@' + profile }]
            : []
        })
      const options = (css: string): PageOptions => ({
        css,
        bots,
        canAsk: q.canAsk === true,
        locale: q.locale === 'zh-Hans' || q.locale === 'zh-Hant' ? q.locale : 'en',
        show: async (other, look) => {
          if (!bots.some((bot) => bot.profile === other)) throw Error('Choose a Bot that has this page.')
          const id = owner(other),
            { pages } = await run({ action: 'list', profile: other })
          const next = pages.find((p) => p.name === page.name)
          if (!next || !id) throw Error('This plugin page is no longer available.')
          await launch(other, next, look.dark, () => owner(other) === id, options(look.css))
        },
      })
      await launch(profile, page, q.dark === true, current, options(themeCSS(q.theme)))
    } else if (q.action !== 'rescan' && q.action !== 'list') throw Error('Choose an installed page.')
    return { pages }
  }
  return run
}
export const dashboardOrigin = 'hq-plugin://page'
export const dashboardRoot = (name: string, profile: string) =>
  '/dashboard-plugins/' + (profile === 'default' ? '' : '@' + encodeURIComponent(profile) + '/') + name + '/'
function scopedBody(body: unknown, profile: string) {
  if (!body || typeof body !== 'object') return
  for (const [key, value] of Object.entries(body)) {
    if (/^(?:profile|profile_id|profile_name)$/i.test(key) && value !== profile) throw Error('Invalid Bot.')
    scopedBody(value, profile)
  }
}
export type PageRoute = { request: HttpRequest; kind: 'api' | 'asset' }
export function dashboardRoute(
  url: URL,
  method: string,
  page: DashboardPage,
  profile: string,
  locked: boolean,
  body?: unknown,
): PageRoute | undefined {
  if (
    url.protocol !== 'hq-plugin:' ||
    url.host !== 'page' ||
    url.username ||
    url.password ||
    url.href.length > 8192 ||
    !named(page.name) ||
    !validProfile(profile)
  )
    return
  const base = dashboardRoot(page.name, profile)
  const unscoped = dashboardRoot(page.name, 'default')
  const api = '/api/plugins/' + page.name
  const path = url.pathname
  if (path.startsWith(base) || path.startsWith(unscoped)) {
    const file = path.slice(path.startsWith(base) ? base.length : unscoped.length)
    if (!asset(file) || method !== 'GET' || body !== undefined) return
    return { kind: 'asset', request: { profile, path: base + file } }
  }
  if (
    !page.hasApi ||
    (path !== api && !path.startsWith(api + '/')) ||
    !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ||
    (locked && method !== 'GET')
  )
    return
  try {
    const decoded = decodeURIComponent(path)
    if (
      /[?#%\\\x00-\x1f\x7f]/.test(decoded) ||
      decoded.split('/').some((s) => s === '.' || s === '..') ||
      decoded.includes('//')
    )
      return
    scopedBody(body, profile)
  } catch {
    return
  }
  const query = Object.fromEntries(
    [...url.searchParams].filter(([k]) => !/^(?:profile|profile_id|profile_name)$/i.test(k)),
  )
  return {
    kind: 'api',
    request: {
      profile,
      path,
      includeDefaultProfile: true,
      method: method as HttpRequest['method'],
      query,
      body,
    },
  }
}
/** Only a web or mail address leaves the page, and only after the person has seen it. */
export function pageLink(raw: string) {
  const url = URL.parse(raw)
  if (!url || url.href.length > 8192 || url.username || url.password) return
  return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : undefined
}
