import {
  browserPlugin,
  pushPlugin,
  versionAtLeast,
  wantedBrowser,
  wantedPush,
  type AddOnRun,
  type Say,
} from './addOns'
import { record, string } from './identity'

// What an add-on update brings, one line for each version (the iPhone app's AddOnChanges). The add-ons' own
// release commits name each version. The notes below cover an offline Mac and commits worded for developers.
export type AddOnChange = { version: string; line: string }
export type AddOnChanges = {
  plugin: string
  from?: string
  to: string
  lines: AddOnChange[]
  /** GitHub's answer is still on its way. */
  loading: boolean
  /** The Bots that need their own copy, when it isn't all of them. */
  bots: string[]
}
export type ChangingAddOn = typeof pushPlugin | typeof browserPlugin
export const addOnName: Record<string, string> = {
  [pushPlugin]: 'HQ add-on',
  [browserPlugin]: 'Browser add-on',
}
const repo = 'mrcharlesiv/hermes-hq-plugins'
export const releasesUrl = (plugin: ChangingAddOn) =>
  'https://api.github.com/repos/' + repo + '/commits?path=' + encodeURIComponent(plugin) + '&per_page=60'

const builtIn: Record<string, [string, string][]> = {
  [pushPlugin]: [
    ['0.9.94', 'Moves 1Password Private vault logins to a shared Main vault when you tick the option'],
    ['0.9.93', 'Requires and verifies real product and hotel photos on interactive cards'],
    ['0.9.92', 'Delivers reply alerts for local Bot Chats and lets bots tick your task steps when asked'],
    ['0.9.91', 'Shows context before clarify question cards and replies in chat when asked to explain'],
    ['0.9.90', 'Lets other add-ons send suggestions directly to Tasks › Ideas'],
    ['0.9.89', 'Fixes vault login autofill on Hermes 0.23.4 and alerts when a bot asks for your browser'],
    ['0.9.88', 'Adds Tasks › Ideas source toggles and multi-bot sweeps'],
    ['0.9.87', 'Bots show flights, hotels, and products as interactive cards instead of plain tables'],
    [
      '0.9.86',
      'Adds travel cards, Cc and Bcc on email drafts, product links on orders, and connector ask-before-running rules',
    ],
    ['0.9.85', 'Goal tasks carry attached files, links, and notes through when accepted'],
    ['0.9.82', 'Bots ask once before buying and tasks note when awaited items arrive'],
    ['0.9.81', '1Password logins only fill on the exact site requested'],
    ['0.9.80', 'Restores pull request status badges on Hermes 0.23.3+'],
    ['0.9.79', 'Matches pull request badges to the right public PR after notes-only merges'],
    ['0.9.76', 'Shows public pull request numbers for merged work'],
    ['0.9.75', 'Tracks every pull request and branch per chat'],
    ['0.9.74', 'Suggests titles for new tasks without renaming existing ones, and adds Goals'],
    ['0.9.73', 'Keeps empty branches from showing as open pull request work'],
    ['0.9.71', 'Speeds up pull request status checks for coding projects'],
    ['0.9.70', 'Marks merged and closed branches immediately and links projects to repositories'],
    ['0.9.68', 'Shows each chat’s branch status (open, merged locally, or merged publicly)'],
    ['0.9.67', 'Tracks what became of pull requests opened from a chat'],
    ['0.9.65', 'Silences alerts for the chat you already have open on screen'],
    ['0.9.64', 'Shows images a bot made before asking about them, plus ask-to-act cards'],
    ['0.9.62', 'Delivers login and one-time code requests from sign-in frames inside a page'],
    ['0.9.61', 'Adds the Soft look for dashboard tiles'],
    ['0.9.60', 'Adds shopping product and order cards with payment approval safeguards'],
    [
      '0.9.59',
      'Lets bots check for emailed/texted codes first and request a single 1Password login on approval',
    ],
    [
      '0.9.58',
      'Applies plugin updates only when packages, findings, and capabilities match what you approved',
    ],
    ['0.9.57', 'Shows approval and question cards when a bot handles a scheduled job report'],
    ['0.9.54', 'Opens the parent chat when tapping a helper agent’s approval alert'],
    ['0.9.53', 'Adds task priority, tags, reminders, start dates, repeat schedules, and files'],
    ['0.9.52', 'Lets you approve and install plugin updates that add Python packages from the app'],
    ['0.9.50', 'Improves dashboard tile layout so status boards fit cleanly at every size'],
    ['0.9.47', 'Adds draft message cards so you can review, edit, or send before a bot messages anyone'],
    ['0.9.45', 'Fixes daily Task Ideas runs saving suggestions on newer Hermes gateways'],
    ['0.9.44', 'Matches login and code prompts to the exact site tab the bot asked for'],
    ['0.9.42', 'Keeps scheduled job images when a bot summarizes them in its chat'],
    ['0.9.40', 'Refreshes the task list after updates and reports the add-on’s version'],
    ['0.9.39', 'Adds Task Ideas suggestions'],
    ['0.9.38', 'Adds a dedicated Task Page for every task'],
    ['0.9.37', 'Adds per-task chats, watches, and pre-due checks'],
    ['0.9.36', 'Adds custom task sections and lets you turn Tasks off completely'],
    ['0.9.32', 'Adds shared Tasks between you and your bots'],
  ],
  [browserPlugin]: [
    ['3.13.2', 'Restores browser handoff for Browser Use cloud sessions'],
    ['3.13.1', 'Alerts when a bot asks for your browser and improves manual checkout fallback'],
    ['3.13.0', 'Adds opt-in on-demand Chrome so browsers start only when needed'],
    ['3.12.0', 'Sends every pointer drag sample in order for smoother dragging'],
    ['3.11.0', 'Reports whether Hermes is hosted for Browser Use Cloud setup'],
    ['3.10.0', 'Adds Use for All Bots for Browser Use Cloud'],
    ['3.9.0', 'Adds Browser Use Cloud support so bots can browse in the cloud'],
    ['3.8.1', 'Shows the active site the bot is viewing in the chat’s browsing chip'],
    ['3.8.0', 'Adds compatibility with Hermes 0.22.6 and newer while supporting older gateways'],
    ['3.7.0', 'Forwards browser alerts, prompts, and sign-in account choosers to your device'],
  ],
}

const plainVersion = /^\d+(?:\.\d+)+$/
const compare = (a: string, b: string) => (a === b ? 0 : versionAtLeast(a, b) ? -1 : 1)
const newerThan = (version: string, after?: string) => !after || !versionAtLeast(after, version)

/** Release notes newer than `after`, newest first. */
export function builtInChanges(plugin: string, after?: string, limit = 25): AddOnChange[] {
  return (builtIn[plugin] ?? [])
    .filter(([version]) => newerThan(version, after))
    .slice(0, limit)
    .map(([version, line]) => ({ version, line }))
}

/** A release commit's words without code names, attributions and what follows the first ";". */
export function tidyLine(text: string) {
  let words = text.trim().split(';')[0].trim()
  if (words.split('(').length > words.split(')').length) words = words.slice(0, words.lastIndexOf('(')).trim()
  words = words
    .replace(/\s*\([^()]*(?:\b[A-Za-z0-9]+_\w+|\b[a-z]\w+\.[a-z]\w+\b|`[^`]*`)[^()]*\)/g, '')
    .replace(/\s*\((?:owner\b[^()]*|issue\s+#\d+[^()]*|[a-z0-9-]+#\d+[^()]*)\)/gi, '')
    .trim()
  if (words.length > 120) words = words.slice(0, 119).trim() + '…'
  return words && words[0].toUpperCase() + words.slice(1)
}

/** One line for each version the commits name. A version's oldest commit is its release. */
export function releaseChanges(commits: unknown, plugin: string, after?: string, limit = 25): AddOnChange[] {
  const lines = new Map<string, string>()
  for (const item of Array.isArray(commits) ? commits.slice(0, 200) : []) {
    const subject = string(record(record(item).commit).message)
      .split('\n')[0]
      .slice(0, 2000)
    const colon = subject.indexOf(':')
    if (colon < 0) continue
    // "hermes-hq-push 0.9.89 & hermes-hq-browser 3.13.1: …" releases both.
    const version = subject
      .slice(0, colon)
      .split(/[&+]/)
      .map((part) => part.trim())
      .filter((part) => part.toLowerCase().startsWith(plugin + ' '))
      .map((part) => part.slice(plugin.length).trim().replace(/^v/i, ''))
      .find((part) => plainVersion.test(part))
    const line = tidyLine(subject.slice(colon + 1))
    if (version && line && newerThan(version, after)) lines.set(version, line)
  }
  return [...lines]
    .map(([version, line]) => ({ version, line }))
    .sort((a, b) => compare(a.version, b.version))
    .slice(0, limit)
}

/** Live releases with the built-in notes over them, which are worded for people. */
export function mergeChanges(live: AddOnChange[], plugin: string, after?: string, limit = 25) {
  const lines = new Map(
    live.filter((row) => newerThan(row.version, after)).map((row) => [row.version, row.line]),
  )
  for (const row of builtInChanges(plugin, after, limit)) lines.set(row.version, row.line)
  return [...lines]
    .map(([version, line]) => ({ version, line }))
    .sort((a, b) => compare(a.version, b.version))
    .slice(0, limit)
}

/** What the sheet shows for one add-on. `live` is undefined until GitHub has answered. */
export function changesFor(
  plugin: ChangingAddOn,
  q: { from?: string; setUp: boolean; bots: string[]; live?: AddOnChange[] },
): AddOnChanges {
  const from = q.from && plainVersion.test(q.from) ? q.from : undefined
  const lines = mergeChanges(q.live ?? [], plugin, from, q.setUp && !from ? 5 : 25)
  const wanted = plugin === pushPlugin ? wantedPush : wantedBrowser
  const newest = lines[0]?.version
  return {
    plugin,
    from,
    to: newest && versionAtLeast(newest, wanted) ? newest : wanted,
    lines,
    loading: !q.live,
    bots: q.bots,
  }
}

/** "0.9.85 → 0.9.94", as a sentence and its values. */
export function versionWords({ from, to }: AddOnChanges, setUp: boolean): Say {
  if (!from) return { key: setUp ? 'New · %@' : 'To %@', values: [to] }
  return from === to ? { key: '%@ · newer build', values: [to] } : { key: '%1$@ → %2$@', values: [from, to] }
}

/** Said when no version has a line of its own. */
export function fallbackLine({ plugin, from, to, bots }: AddOnChanges, setUp: boolean) {
  const push = plugin === pushPlugin
  if (setUp)
    return push
      ? 'Installs the HQ add-on for alerts, question and draft cards, shared tasks, goals, and live activity updates.'
      : 'Installs the browser add-on so you can watch a Bot’s browser live and take over when it needs you.'
  if (from === to)
    return bots.length
      ? 'Brings the remaining Bots onto version %@ so every Bot has the same features and fixes.'
      : 'Reinstalls version %@ with the latest build fixes.'
  return push
    ? 'Upgrades the HQ add-on with the latest fixes and features for notifications, interactive cards, tasks, and goals.'
    : 'Upgrades the browser add-on with the latest live browser watching, takeover, and Hermes compatibility fixes.'
}
export const showsChanges = (run: AddOnRun) =>
  !!run.changes?.length && (run.phase === 'asking' || run.phase === 'working')
