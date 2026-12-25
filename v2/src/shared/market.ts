import type { Listing } from '../../electron/marketplace'
import { uiText } from './localization'
import { fill } from './modelFallback'

// The Marketplace's words, picks and addresses, kept the same as the iPhone app's.
export const publisher = 'https://hermes-agent.nousresearch.com'
export const marketWebsite = publisher + '/marketplace'
export const pluginGuide = publisher + '/docs/developer-guide/plugins'

export const pluginCategories: Record<string, string> = {
  memory: 'Memory',
  tools: 'Tools',
  models: 'Models',
  web: 'Web & Browser',
  voice: 'Voice',
  platform: 'Messaging',
  automation: 'Automation',
  general: 'General',
  desktop: 'Hermes Desktop',
}
/** Who publishes a skill, in the order the Publisher menu shows them. */
export const skillSources = ['built-in', 'optional', 'NVIDIA', 'OpenAI', 'HuggingFace', 'Anthropic']
export function sourceWord(source: string) {
  switch (source) {
    case 'built-in':
    case 'bundled':
      return uiText('Built into Hermes')
    case 'optional':
    case 'official':
      return 'Nous'
    case 'HuggingFace':
      return 'Hugging Face'
    default:
      return source
  }
}
export function publisherCounts(rows: Listing[]) {
  const counts = new Map<string, number>()
  for (const row of rows) if (row.kind === 'Skill') counts.set(row.source, (counts.get(row.source) ?? 0) + 1)
  return skillSources.filter((id) => counts.has(id)).map((id): [string, number] => [id, counts.get(id)!])
}

/** 68262 → "68k", 1799 → "1.8k", 412 → "412". */
export function starWords(count: number) {
  if (count >= 10_000) return Math.floor(count / 1000) + 'k'
  if (count < 1000) return String(count)
  const tenths = Math.floor((count + 50) / 100)
  return tenths / 10 + 'k'
}

export function hermesWords(requires: string) {
  const words = requires
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) =>
      part.startsWith('>=')
        ? fill('%@ or newer', part.slice(2).trim())
        : part.startsWith('<') && !part.startsWith('<=')
          ? fill('before %@', part.slice(1).trim())
          : part.startsWith('==')
            ? fill('exactly %@', part.slice(2).trim())
            : part,
    )
  return words.join(', ')
}
export function platformWords(platforms: string[]) {
  const names = platforms.map(
    (id) => ({ macos: 'macOS', linux: 'Linux', windows: 'Windows' })[id.toLowerCase()] ?? id,
  )
  if (!names.length) return uiText('Every system Hermes runs on')
  return names.length === 1 ? names[0] : fill('%@ and %@', names.slice(0, -1).join(', '), names.at(-1)!)
}

/** Most listings end with "Disclosure — …": what the plugin sends where, and what it runs. */
export function splitDisclosure(description: string): { about: string; disclosure?: string } {
  const text = description.trim()
  for (const marker of ['Disclosure — ', 'Disclosure - ', 'Disclosure: ', 'Disclosure —']) {
    const at = text.indexOf(marker)
    if (at < 0) continue
    const about = text.slice(0, at).trim(),
      rest = text.slice(at + marker.length).trim()
    if (!rest) return { about: about || text }
    return { about: about || rest, disclosure: rest[0].toUpperCase() + rest.slice(1) }
  }
  return { about: text }
}

export const installCommand = (row: Pick<Listing, 'kind' | 'identifier'>) =>
  'hermes ' + (row.kind === 'Skill' ? 'skills' : 'plugins') + ' install ' + row.identifier

const path = (value: string) => value.split('/').filter(Boolean).map(encodeURIComponent).join('/')
export const marketPage = (row: Listing) =>
  marketWebsite +
  '/' +
  (row.kind === 'Skill' ? 'skills/' + path(row.slug) : encodeURIComponent(row.identifier))

/** The skill's own instructions on GitHub, read from what installs it. */
export function skillFile(identifier: string) {
  const parts = identifier.split('/').filter(Boolean)
  if (parts.length < 3 || parts.some((part) => part === '.' || part === '..')) return ''
  const [owner, repo, ...rest] =
    parts[0] === 'official' ? ['NousResearch', 'hermes-agent', 'optional-skills', ...parts.slice(1)] : parts
  return (
    'https://raw.githubusercontent.com/' +
    [owner, repo, 'HEAD', ...rest, 'SKILL.md'].map(encodeURIComponent).join('/')
  )
}
/** SKILL.md without its front matter. The page already shows the name and tags. */
export function skillBody(text: string) {
  if (!text.startsWith('---')) return text
  const lines = text.split('\n')
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
  return end < 0
    ? text
    : lines
        .slice(end + 1)
        .join('\n')
        .trim()
}
/** A README is read here as words. Its page markup and comments stay out, except inside code. */
export function readmeText(text: string) {
  return text
    .split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[^\n]*$|`[^`\n]+`)/m)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(
              /<\/?(?:a|b|br|center|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul|video)\b[^<>]*>/gi,
              '',
            ),
    )
    .join('')
}

// MARK: Picks

const week = 7 * 86400000
const plugins = (rows: Listing[]) => rows.filter((row) => row.kind === 'Plugin')
const stars = (row: Listing) => row.stars ?? -1
/** The website's own picks, starting at this week's. Without any, a new or well-liked official plugin. */
export function featuredPicks(rows: Listing[], now = Date.now()) {
  const curated = plugins(rows)
    .filter((row) => row.featured)
    .sort((a, b) => a.featured - b.featured)
  if (curated.length) {
    const start = Math.floor(now / week) % curated.length
    return [...curated.slice(start), ...curated.slice(0, start)]
  }
  const official = plugins(rows).filter((row) => row.tier === 'Official')
  const fresh = official
    .filter((row) => row.image && row.added > now - 30 * 86400000)
    .sort((a, b) => b.added - a.added)
  const best = [...official].sort(
    (a, b) => Number(!!b.image) - Number(!!a.image) || (b.stars ?? 0) - (a.stars ?? 0),
  )
  return [fresh[0] ?? best[0]].filter(Boolean)
}
export const qualityOfLife = (rows: Listing[]) =>
  plugins(rows)
    .filter((row) => ['Tools', 'Hermes Desktop'].includes(row.category) && !row.featured)
    .sort((a, b) => stars(b) - stars(a))
    .slice(0, 4)
/** The community maintainer with the most plugins, and four of theirs. */
export function spotlight(rows: Listing[]) {
  const community = plugins(rows).filter((row) => row.tier === 'Community' && row.author)
  const counts = new Map<string, number>()
  for (const row of community) counts.set(row.author, (counts.get(row.author) ?? 0) + 1)
  const [maker, count] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? ['', 0]
  if (count < 2) return
  return {
    maker,
    picks: community
      .filter((row) => row.author === maker)
      .sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0))
      .slice(0, 4),
  }
}
export const nousSkills = (rows: Listing[]) =>
  rows.filter((row) => row.kind === 'Skill' && row.source === 'optional')
/** More from the same maker, or for a skill more of the same kind. */
export function relatedListings(rows: Listing[], entry: Listing) {
  const all =
    entry.kind === 'Plugin'
      ? plugins(rows).filter((row) => !!entry.author && row.author === entry.author)
      : rows
          .filter((row) => row.kind === 'Skill' && row.category === entry.category)
          .sort((a, b) => Number(b.tier === 'Official') - Number(a.tier === 'Official'))
  return { all, more: all.filter((row) => row.identifier !== entry.identifier).slice(0, 4) }
}

export function sourceNote(entry: Listing) {
  if (entry.kind === 'Skill')
    return entry.tier === 'Official'
      ? uiText('An official skill from Nous. The gateway checks it before it is installed.')
      : fill(
          'Published by %@ and listed in the Hermes Marketplace. The gateway checks it before it is installed.',
          sourceWord(entry.source),
        )
  return uiText(
    entry.tier === 'Official'
      ? 'An official plugin, made by Nous. Hermes installs the exact version listed here.'
      : entry.tier === 'Certified'
        ? 'Certified: made by the company behind the service, checked by Nous. Hermes installs the exact version Nous reviewed.'
        : 'Made by the Hermes community. Nous reviewed this exact version before listing it, and Hermes installs only that version.',
  )
}
const pageWords = [
  'dashboard tab',
  'dashboard page',
  'dashboard-only',
  'dashboard only',
  'dashboard plugin',
  'dashboard and desktop plugin',
  'from the hermes dashboard',
  'for the hermes dashboard',
  'in the hermes dashboard',
  'hermes dashboard and desktop',
]
/** What to expect once it is installed. */
export function installNote(entry: Listing) {
  if (entry.kind === 'Skill') return ''
  const text = entry.description.toLowerCase()
  if (pageWords.some((words) => text.includes(words))) return uiText('It adds a page you can open in HQ.')
  if (entry.category === 'Hermes Desktop')
    return uiText(
      'This one adds to the Hermes desktop app on the computer running Hermes. It won’t show in HQ.',
    )
  if (entry.keys.length)
    return fill(
      entry.keys.length === 1
        ? 'It needs a key once it’s installed: %@.'
        : 'It needs keys once it’s installed: %@.',
      entry.keys.slice(0, 3).join(', '),
    )
  return ''
}

/** Chat apps a Bot can answer in. Each opens Messaging. */
export const chatApps: [string, string][] = [
  ['Telegram', 'Chat with Hermes through a Telegram bot.'],
  ['Discord', 'Bring Hermes into servers and direct messages.'],
  ['Slack', 'Connect Hermes to your Slack workspace.'],
  ['WhatsApp', 'Message your bot through WhatsApp.'],
  ['Signal', 'Reach Hermes through private Signal chats.'],
  ['Matrix', 'Connect rooms and direct messages to Hermes.'],
]
