import { useEffect } from 'react'
import { get, set, toast, useHQ } from './store'
import { isOpenClaw, isRemote } from './shared/availability'
import { localMainBot } from './shared/mainBot'
import { mergePages, pagesDue, pluginPageName, themeTokens } from './shared/pluginPages'
import { language, uiText } from './shared/localization'
import { gatewayScope } from './sessionReads'
import type { DashboardPage } from '../electron/dashboard'

/** The gateway and account the pages were read from. */
let readOwner = ''
let last: number | undefined
let request = 0
/** Bots a card needs the pages of. The card has already asked them for something. */
const asked = new Set<string>()
let read = new Map<string, DashboardPage[]>()
/** Bots whose pages changed and have not been read again. A newer request takes them over. */
let stale = new Set<string>()

const visible = () =>
  get()
    .bots.filter((b) => !b.hidden && !b.members && b.id !== 'all')
    .map((b) => b.id)
function publish() {
  const pluginPages = mergePages(read, visible())
  set((s) =>
    s.host && JSON.stringify(s.host.pluginPages) !== JSON.stringify(pluginPages)
      ? { host: { ...s.host, pluginPages } }
      : {},
  )
}
/** A remote gateway answers for every Bot. A local Bot would have to start first, so only the ones in use are asked. */
function readable() {
  const bots = visible(),
    s = get()
  if (isRemote(s.host)) return bots
  const used = new Set([
    'default',
    s.threads[s.key]?.profile,
    s.reply?.key && s.threads[s.reply.key]?.profile,
    s.active,
  ])
  return bots.filter((id) => used.has(id) || asked.has(id) || read.has(id))
}
export async function refreshPluginPages(force = false) {
  const s = get(),
    now = gatewayScope(s.host)
  if (now !== readOwner) {
    readOwner = now
    last = undefined
    read = new Map()
    stale = new Set()
  }
  if (s.status !== 'online' || !s.host || isOpenClaw(s.host)) return
  const wanted = readable()
  // A Bot opened since the last read is worth a look before its ten minutes are up.
  if (force || pagesDue(last)) stale = new Set(wanted)
  const due = wanted.filter((id) => stale.has(id) || !read.has(id))
  if (!due.length) return publish()
  last = Date.now()
  const ticket = ++request
  let answered = 0
  await Promise.all(
    [0, 1].map(async () => {
      while (due.length && ticket === request) {
        const profile = due.shift()!
        const pages = await window.hq
          .call('dashboardPages', { action: 'list', profile })
          .then((r) => r.pages)
          .catch(() => undefined)
        if (ticket !== request || gatewayScope(get().host) !== now) return
        stale.delete(profile)
        if (pages) {
          answered++
          read.set(profile, pages)
          publish()
        } else if (!read.has(profile)) read.set(profile, [])
      }
    }),
  )
  if (ticket === request && !answered) {
    last = undefined
    for (const [id, pages] of read) if (!pages.length) read.delete(id)
  }
}

/** How many views list the pages now. */
let watching = 0
/** Reads the pages once a place that lists them is open, or one of them is pinned. A card's own Bot is asked too. */
export function usePluginPages(wanted: boolean, profile?: string) {
  const scope = useHQ((s) => (s.status === 'online' && !isOpenClaw(s.host) ? gatewayScope(s.host) : ''))
  const roster = useHQ((s) =>
    s.bots
      .filter((b) => !b.hidden && !b.members)
      .map((b) => b.id)
      .join('\n'),
  )
  const active = useHQ((s) => s.threads[s.key]?.profile)
  // A new connection replaces the host. Put back what is already known.
  const missing = useHQ((s) => !!s.host && !s.host.pluginPages)
  useEffect(() => {
    if (!wanted || !scope || !roster) return
    if (profile) asked.add(profile)
    if (read.size && gatewayScope(get().host) === readOwner) publish()
    // Passing through More or Search on the way elsewhere shouldn't ask anything.
    const timer = setTimeout(() => void refreshPluginPages(), 800)
    return () => clearTimeout(timer)
  }, [wanted, scope, roster, active, missing, profile])
  useEffect(() => {
    if (!wanted) return
    watching++
    return () => {
      watching--
    }
  }, [wanted])
}
// A plugin was installed, turned on or off, or rescanned. Read again now, or when someone next looks.
if (typeof window !== 'undefined')
  window.addEventListener('hq-gbrain-changed', () => {
    last = undefined
    if (watching) void refreshPluginPages(true)
  })

function theme() {
  const style = getComputedStyle(document.documentElement)
  return Object.fromEntries(themeTokens.map((name) => [name, style.getPropertyValue(name).trim()]))
}
const look = () => ({ dark: document.documentElement.dataset.theme === 'dark', theme: theme() })
let following = false
/** Open pages follow the app's look while it changes. */
function followTheme() {
  if (following) return
  following = true
  let timer: ReturnType<typeof setTimeout> | undefined,
    sent = JSON.stringify(look())
  new MutationObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const next = look(),
        text = JSON.stringify(next),
        profile = visible()[0]
      if (text === sent || !profile) return
      sent = text
      void window.hq.call('dashboardPages', { action: 'theme', profile, ...next }).catch(() => {})
    }, 120)
  }).observe(document.documentElement, { attributes: true })
}

/** Opens a page in its own window, with the other Bots that have it and the app's look. */
export async function openPluginPage(profile: string, page: Pick<DashboardPage, 'name' | 'revision'>) {
  followTheme()
  const s = get()
  const profiles = new Set([
    profile,
    ...(s.host?.pluginPages?.find((p) => p.name === page.name)?.profiles ?? []),
  ])
  const bots = s.bots.filter((b) => profiles.has(b.id)).map((b) => ({ profile: b.id, name: b.name }))
  await window.hq.call('dashboardPages', {
    action: 'open',
    profile,
    name: page.name,
    revision: page.revision,
    ...look(),
    bots,
    locale: language,
    canAsk: !s.host?.readOnly && !s.host?.cloudAgent && !!localMainBot(s),
  })
}
/** From More, a pin or search: this chat's Bot when it has the page, else the first one that does. */
export async function openPluginPlace(id: string, current?: string) {
  const name = pluginPageName(id)
  const place = get().host?.pluginPages?.find((p) => p.name === name)
  if (!place) return toast(uiText('This page is unavailable. Check the plugin in Settings.'))
  const profile = current && place.profiles.includes(current) ? current : place.profiles[0]
  try {
    const { pages } = await window.hq.call('dashboardPages', { action: 'list', profile })
    const page = pages.find((p) => p.name === name)
    if (!page) {
      void refreshPluginPages(true)
      throw Error(uiText('This page is unavailable. Check the plugin in Settings.'))
    }
    await openPluginPage(profile, page)
  } catch (e) {
    toast(e)
  }
}
