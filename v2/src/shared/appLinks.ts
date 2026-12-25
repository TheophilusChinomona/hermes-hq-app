import { absoluteFolder, plainFolder } from './folderPath'
import type { Listing } from '../../electron/marketplace'
import type { ProjectInfo } from '../../vendor/hermes/gateway-contract.generated'
import { projectDirectory, projectKey } from './projectChats'
import { tickable } from './tasksWidget'

/** What a hermes:// link from outside HQ may ask for. A link opens a place. It never sends, installs or records by itself. */
export type AppLink =
  | { to: 'session'; sid: string }
  | { to: 'newChat'; bot: string; project?: string; message?: string }
  | { to: 'talk'; bot: string }
  | { to: 'job'; id: string; profile?: string }
  | { to: 'page'; page: 'quick-actions' | 'tiles' | 'tasks'; account?: string }
  /** A widget's tile, by the widget's own keys. */
  | { to: 'tile'; key: string; account: string }
  /** A task on the Tasks widget, and its New Task. */
  | { to: 'task'; id: string; account: string }
  | { to: 'newTask'; account?: string }
  | { to: 'plugin'; name: string }
  | { to: 'skill'; id: string }
  | { to: 'app' }
  | { to: 'phone' }
  | { to: 'unavailable' }
export type AppLinkEvent = { kind: 'appLink'; link: AppLink }

const control = /[\x00-\x1f\x7f]/
const bytes = (text: string) => new TextEncoder().encode(text).length

/** The same bounds as the iPhone. Undefined: not ours, or malformed, and ignored without a word. */
export function appLink(raw: string): AppLink | undefined {
  if (typeof raw !== 'string' || bytes(raw) > 32768) return
  // The kind is case-sensitive as written, so it is read from the text and not from the parsed host.
  const kind = /^hermes:\/\/([^/?#]*)/i.exec(raw)?.[1] ?? ''
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(kind) || raw.includes('#') || control.test(raw)) return
  const url = URL.parse(raw)
  if (!url || url.username || url.password || url.port || kind === 'connect') return
  if (kind === 'session') {
    const sid = /^hermes:\/\/session\/([A-Za-z0-9_-]{1,160})$/i.exec(raw)?.[1]
    return sid && !sid.startsWith('draft-') ? { to: 'session', sid } : undefined
  }
  let name: string
  // A plus sign stays a plus sign, as it does on the iPhone.
  const params = [...new URLSearchParams(url.search.replaceAll('+', '%2B'))]
  try {
    name = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '')
  } catch {
    return
  }
  if (
    name.length > 1024 ||
    control.test(name) ||
    params.length > 32 ||
    params.some(
      ([key, value]) =>
        !key || key.length > 64 || value.length > 16384 || control.test(key) || control.test(value),
    )
  )
    return
  const last = (key: string) => params.findLast(([name]) => name === key)?.[1].trim() || undefined
  const first = (key: string) => params.find(([name]) => name === key)?.[1].trim()
  switch (kind) {
    case 'new-chat': {
      const bot = last('bot')
      return bot
        ? { to: 'newChat', bot, project: last('project'), message: last('message') }
        : { to: 'unavailable' }
    }
    case 'talk': {
      const bot = last('bot')
      return bot ? { to: 'talk', bot } : { to: 'unavailable' }
    }
    case 'job': {
      if (!name) return { to: 'unavailable' }
      const split = name.indexOf('|')
      return split < 0
        ? { to: 'job', id: name }
        : { to: 'job', profile: name.slice(0, split), id: name.slice(split + 1) }
    }
    case 'quick-actions':
      return { to: 'page', page: 'quick-actions' }
    case 'phone-call':
      return { to: 'phone' }
    case 'plugin':
    case 'skill': {
      const id = name === 'install' ? first(kind === 'plugin' ? 'catalog' : 'identifier') : undefined
      return id === undefined
        ? { to: 'unavailable' }
        : kind === 'plugin'
          ? { to: 'plugin', name: id }
          : { to: 'skill', id }
    }
    case 'widget': {
      // A widget names its tile or task by the phone's own account key. Another device opens that page.
      if (
        (name === 'tile' || name === 'task') &&
        !['id', 'account'].every((key) => /^[A-Za-z0-9_.-]{1,160}$/.test(first(key) ?? ''))
      )
        return { to: 'app' }
      // A widget names its tile or task by its account's key. One of another device, or since removed, opens its page.
      const id = first('id') ?? '',
        account = /^[0-9a-f]{16}$/.test(first('account') ?? '') ? first('account') : undefined
      if (name === 'tile' && account && /^[0-9a-f]{16}$/.test(id)) return { to: 'tile', key: id, account }
      if (name === 'tile' || name === 'tiles') return { to: 'page', page: 'tiles' }
      if (name === 'task' && account && tickable(id)) return { to: 'task', id, account }
      if (name === 'new-task') return { to: 'newTask', ...(account && { account }) }
      if (name === 'task' || name === 'tasks')
        return { to: 'page', page: 'tasks', ...(account && { account }) }
      return { to: 'app' }
    }
    default:
      return { to: 'unavailable' }
  }
}

/** The Bot a link names: its profile, else its shown name in any case. */
export function linkedBot<T extends { id: string; name: string }>(bots: T[], wanted: string) {
  const fold = (text: string) => text.toLocaleLowerCase()
  return bots.find((bot) => bot.id === wanted) ?? bots.find((bot) => fold(bot.name) === fold(wanted))
}

/** `id` is missing when only another Bot holds the project. */
export type ProjectChoice = { id?: string; name: string; key: string; folder?: string }
/** The projects a link may mean, one for each folder. An exact folder wins; a shared name asks which folder. */
export function linkedProjects(
  lists: { profile: string; projects: ProjectInfo[] }[],
  profile: string,
  wanted: string,
): ProjectChoice[] {
  const text = wanted.trim(),
    folder = plainFolder(text)
  const found = new Map<string, { choice: ProjectChoice; names: string[] }>()
  for (const list of [...lists].sort(
    (a, b) => Number(b.profile === profile) - Number(a.profile === profile),
  )) {
    const own = list.profile === profile
    for (const row of list.projects) {
      const path = projectDirectory(row)
      // Only a folder can be shared. A project without one stays with its Bot.
      if (row.archived || (!own && !absoluteFolder(path))) continue
      const key = projectKey(row, list.profile),
        name = row.name.toLocaleLowerCase()
      const same = found.get(key)
      if (same) same.names.push(name)
      else
        found.set(key, {
          names: [name],
          choice: { ...(own ? { id: row.id } : {}), name: row.name, key, folder: path },
        })
    }
  }
  const rows = [...found.values()]
  const exact = rows.find((row) => row.choice.folder === folder)
  return (exact ? [exact] : rows.filter((row) => row.names.includes(text.toLocaleLowerCase()))).map(
    (row) => row.choice,
  )
}

/** A plugin link only names a listed plugin. A skill nobody listed still gets a page that says where it is from. */
export function linkedListing(
  link: Extract<AppLink, { to: 'plugin' | 'skill' }>,
  rows: Listing[] = [],
  settled = true,
): { listing?: Listing; missing?: string } {
  if (link.to === 'plugin') {
    const listing = rows.find((row) => row.kind === 'Plugin' && row.name === link.name)
    return listing
      ? { listing }
      : settled && rows.some((row) => row.kind === 'Plugin')
        ? { missing: link.name }
        : {}
  }
  const listing = rows.find((row) => row.kind === 'Skill' && row.identifier === link.id)
  if (listing || !settled) return { listing }
  const parts = link.id.split('/').filter(Boolean)
  return {
    listing: {
      kind: 'Skill',
      name: parts.at(-1) ?? link.id,
      identifier: link.id,
      source: parts.length > 1 ? parts[0] : 'community',
      category: 'Other',
      tier: 'Community',
      author: '',
      description: '',
      tags: [],
      requirements: [],
      featured: 0,
      added: 0,
      updated: 0,
      version: '',
      sha: '',
      slug: '',
      platforms: [],
      requiresHermes: '',
      keys: [],
      docs: '',
      readme: '',
      image: '',
    },
  }
}
