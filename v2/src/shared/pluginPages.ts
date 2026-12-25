import { displayName } from './displayName'
import { brainPlugin } from './gbrain'

/** A page a plugin adds, and the Bots that have it. The ID is the iPhone app's too. */
export type PluginPlace = { name: string; label: string; profiles: string[] }
const prefix = 'plugin-page.'
export const pluginPageId = (name: string) => prefix + name
export const pluginPageName = (id: string) =>
  id.startsWith(prefix) && /^[a-zA-Z0-9_][\w.-]{0,127}$/.test(id.slice(prefix.length))
    ? id.slice(prefix.length)
    : undefined
/** GBrain keeps its own row and page. */
export const isPluginPage = (id: string) => !!pluginPageName(id) && id !== pluginPageId(brainPlugin)
/** What a saved pin is called before its page has been read. */
export const pluginPageLabel = (id: string, pages?: PluginPlace[]) => {
  const name = pluginPageName(id) ?? id
  return pages?.find((page) => page.name === name)?.label ?? displayName(name)
}

/** Each page once, with the Bots that have it in the Bot list's order. */
export function mergePages(
  read: ReadonlyMap<string, readonly { name: string; label: string }[]>,
  bots: readonly string[],
): PluginPlace[] {
  const places = new Map<string, PluginPlace>()
  for (const bot of bots)
    for (const { name, label } of read.get(bot) ?? []) {
      if (!pluginPageName(pluginPageId(name))) continue
      const place = places.get(name) ?? { name, label, profiles: [] }
      if (!place.profiles.includes(bot)) place.profiles.push(bot)
      places.set(name, place)
    }
  return [...places.values()].sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }),
  )
}
/** GBrain has its own row, so it is left out of the list. Its window can still switch Bots. */
export const pluginRows = (pages: readonly PluginPlace[] = []) =>
  pages.filter((page) => page.name !== brainPlugin)
/** Pages change when a plugin does, so an ordinary look reads them again only after ten minutes. */
export const pagesDue = (last: number | undefined, now = Date.now()) =>
  last === undefined || now - last >= 600_000

/** The look a plugin page follows. */
export const themeTokens = [
  '--pane',
  '--rail',
  '--surface',
  '--pop',
  '--text',
  '--muted',
  '--quiet',
  '--hover',
  '--active',
  '--soft',
  '--stroke',
  '--line',
  '--strong',
  '--blue',
  '--danger',
  '--positive',
  '--usage-warning',
  '--accent',
  '--on-accent',
  '--on-solid',
  '--radius-group',
] as const
/** Keeps known names with plain color or length values. Nothing here may name an address or end the rule. */
export function themeCSS(theme: unknown) {
  if (!theme || typeof theme !== 'object') return ''
  const rules = themeTokens.flatMap((name) => {
    const value = (theme as Record<string, unknown>)[name]
    return typeof value === 'string' &&
      value.length <= 300 &&
      /^[\w#%(),.\s/+*-]+$/.test(value) &&
      !/url|image|\/\*|var\(/i.test(value) &&
      value.trim()
      ? [name + ':' + value.trim()]
      : []
  })
  return rules.length ? ':root:root{' + rules.join(';') + '}' : ''
}

/** What the page's window says, in the app's language. */
export const windowWords = [
  'Opening %@…',
  'Reload',
  'Show For',
  'Read-only',
  'Try Again',
  'Try again.',
  'Ask Hermes to Restart',
  'Restart Hermes to Finish',
  '%@ is installed, but Hermes loads a plugin’s web routes only when its web server starts. Restart Hermes once and this page will work.',
  '%@ Stopped',
  '%@ Didn’t Start',
  'Couldn’t Open %@',
  'Its page hit an error: %@',
  'Its page hit an error while loading: %@',
  'Its page took too long to load. Try again.',
  'Its page loaded but never showed itself. It may need a newer version of HQ, or of the plugin.',
  'Hermes didn’t send this page’s files. Check that the plugin is on for %@ in Plugins. If it was just installed, Hermes may need a restart first.',
  'Hermes didn’t answer.',
  'HQ couldn’t open the request. Try again.',
  'Hermes had trouble answering this page.',
  'HQ couldn’t reach Hermes.',
] as const

/** Asked first, before the main Bot gets the words below. */
export const restartTitle = 'Restart Hermes so %@ opens in HQ.'
/** What the main Bot is asked when a page's routes need the web server restarted. */
export const restartPrompt = ({ label, plugin, bot }: { label: string; plugin: string; bot: string }) =>
  `Please restart Hermes so the ${plugin} plugin's page (${label}) works in HQ. It's installed and on for ${bot}, but the server hasn't loaded its routes yet: /api/plugins/${plugin}/ answers 404. Do it yourself with your terminal tools; ask me only for what you can't do.

Hermes loads a plugin's web routes only when its web server starts, so restart the server HQ connects to (hermes dashboard or hermes serve). Find how it runs first (whether a launchd, systemd or other service manages it), then restart it the same way, keeping its arguments and profile. Restarting ends this chat's connection for a moment, so tell me before you do it, and schedule the restart in the background to start about 15 seconds after your reply, so it survives this chat (for example nohup sh -c 'sleep 15; <restart command>' >/dev/null 2>&1 &). It must run exactly once: never schedule it with launchctl submit, a LaunchAgent, cron, a systemd timer or anything else that starts it again, because a restart that repeats keeps Hermes down and locks me out. Don't restart anything else.

When you're done, tell me in a sentence what you did.`
