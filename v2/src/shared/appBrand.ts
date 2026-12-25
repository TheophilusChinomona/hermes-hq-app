import { record, string } from './identity'
import { safeWeb, word, type Card } from './chatCards'

// Names a Bot gives an app, and the logo each one has. The same table as the iPhone app's cards.
const names: Record<string, string> = {
  'google mail': 'gmail',
  'spark mail': 'spark',
  'microsoft outlook': 'outlook',
  'google calendar': 'googlecalendar',
  gcal: 'googlecalendar',
  'google drive': 'googledrive',
  'google docs': 'googledocs',
  'google sheets': 'googlesheets',
  'google meet': 'googlemeet',
  meet: 'googlemeet',
  'google chat': 'googlechat',
  teams: 'microsoft_teams',
  'microsoft teams': 'microsoft_teams',
  'ms teams': 'microsoft_teams',
  x: 'twitter',
  'monday.com': 'monday',
  'better stack': 'better_stack',
  betterstack: 'better_stack',
  'amazon web services': 'aws',
  'help scout': 'helpscout',
}
for (const slug of [
  'slack',
  'gmail',
  'spark',
  'outlook',
  'linear',
  'notion',
  'github',
  'gitlab',
  'whatsapp',
  'telegram',
  'discord',
  'twitter',
  'jira',
  'asana',
  'figma',
  'zoom',
  'hubspot',
  'salesforce',
  'stripe',
  'zendesk',
  'intercom',
  'trello',
  'airtable',
  'dropbox',
  'linkedin',
  'sentry',
  'pagerduty',
  'datadog',
  'vercel',
  'netlify',
  'cloudflare',
  'aws',
  'shopify',
  'paypal',
  'calendly',
  'clickup',
  'monday',
  'todoist',
  'supabase',
  'circleci',
  'front',
  'mattermost',
  'basecamp',
  'helpscout',
  'loom',
  'reddit',
])
  names[slug] = slug

const sites: [string, string][] = [
  ['mail.google.com', 'gmail'],
  ['sparkmailapp.com', 'spark'],
  ['calendar.google.com', 'googlecalendar'],
  ['meet.google.com', 'googlemeet'],
  ['chat.google.com', 'googlechat'],
  ['drive.google.com', 'googledrive'],
  ['docs.google.com', 'googledocs'],
  ['outlook.office.com', 'outlook'],
  ['outlook.office365.com', 'outlook'],
  ['outlook.live.com', 'outlook'],
  ['slack.com', 'slack'],
  ['linear.app', 'linear'],
  ['notion.so', 'notion'],
  ['notion.site', 'notion'],
  ['github.com', 'github'],
  ['gitlab.com', 'gitlab'],
  ['teams.microsoft.com', 'microsoft_teams'],
  ['discord.com', 'discord'],
  ['discordapp.com', 'discord'],
  ['atlassian.net', 'jira'],
  ['figma.com', 'figma'],
  ['asana.com', 'asana'],
  ['zoom.us', 'zoom'],
  ['x.com', 'twitter'],
  ['twitter.com', 'twitter'],
  ['telegram.org', 'telegram'],
  ['t.me', 'telegram'],
  ['whatsapp.com', 'whatsapp'],
  ['wa.me', 'whatsapp'],
  ['linkedin.com', 'linkedin'],
  ['sentry.io', 'sentry'],
  ['pagerduty.com', 'pagerduty'],
  ['datadoghq.com', 'datadog'],
  ['vercel.com', 'vercel'],
  ['netlify.com', 'netlify'],
  ['cloudflare.com', 'cloudflare'],
  ['aws.amazon.com', 'aws'],
  ['stripe.com', 'stripe'],
  ['paypal.com', 'paypal'],
  ['shopify.com', 'shopify'],
  ['myshopify.com', 'shopify'],
  ['hubspot.com', 'hubspot'],
  ['salesforce.com', 'salesforce'],
  ['force.com', 'salesforce'],
  ['zendesk.com', 'zendesk'],
  ['intercom.com', 'intercom'],
  ['frontapp.com', 'front'],
  ['trello.com', 'trello'],
  ['airtable.com', 'airtable'],
  ['dropbox.com', 'dropbox'],
  ['calendly.com', 'calendly'],
  ['clickup.com', 'clickup'],
  ['monday.com', 'monday'],
  ['todoist.com', 'todoist'],
  ['supabase.com', 'supabase'],
  ['betterstack.com', 'better_stack'],
  ['circleci.com', 'circleci'],
  ['loom.com', 'loom'],
  ['reddit.com', 'reddit'],
  ['basecamp.com', 'basecamp'],
  ['helpscout.com', 'helpscout'],
  ['mattermost.com', 'mattermost'],
]
/** Kinds of app that come with the system or have no maker of their own. */
export type AppKind =
  | 'messages'
  | 'mail'
  | 'calendar'
  | 'reminders'
  | 'notes'
  | 'phone'
  | 'missedCall'
  | 'voicemail'
  | 'signal'
  | 'incident'
  | 'deploy'
  | 'notification'
const kinds: Record<string, AppKind> = {
  messages: 'messages',
  imessage: 'messages',
  sms: 'messages',
  text: 'messages',
  'text message': 'messages',
  message: 'messages',
  'apple mail': 'mail',
  'icloud mail': 'mail',
  mail: 'mail',
  email: 'mail',
  inbox: 'mail',
  'apple calendar': 'calendar',
  calendar: 'calendar',
  meeting: 'calendar',
  event: 'calendar',
  reminders: 'reminders',
  reminder: 'reminders',
  notes: 'notes',
  'apple notes': 'notes',
  phone: 'phone',
  call: 'phone',
  facetime: 'phone',
  'missed call': 'missedCall',
  voicemail: 'voicemail',
  signal: 'signal',
  incident: 'incident',
  outage: 'incident',
  alert: 'incident',
  monitor: 'incident',
  deploy: 'deploy',
  build: 'deploy',
  ci: 'deploy',
  notification: 'notification',
}
const generic = new Set([
  '',
  'email',
  'mail',
  'inbox',
  'text',
  'sms',
  'message',
  'messages',
  'chat',
  'dm',
  'calendar',
  'meeting',
  'event',
  'notification',
  'alert',
  'incident',
  'deploy',
  'build',
  'ci',
])

/** The maker behind a general name such as "Email", from the link's own site or the sender's address. */
function inferred(link: string, addresses: string[]) {
  const url = link && safeWeb(link) ? new URL(link) : undefined
  const host = url?.hostname.toLowerCase().replace(/\.+$/, '')
  if (host) {
    if (
      (host === 'docs.google.com' || host.endsWith('.docs.google.com')) &&
      url!.pathname.toLowerCase().includes('/spreadsheets')
    )
      return 'googlesheets'
    const site = sites.find(([domain]) => host === domain || host.endsWith('.' + domain))
    if (site) return site[1]
  }
  for (const address of addresses) {
    const domain = /@([a-z\d.-]+)[^@]*$/i.exec(address)?.[1].toLowerCase()
    if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail'
    if (domain === 'outlook.com' || domain === 'hotmail.com' || domain === 'live.com') return 'outlook'
    if (domain === 'icloud.com' || domain === 'me.com') return 'apple mail'
  }
}

/** `site` is the app's own site, when the card's link goes there. */
export type AppBrand = { slug: string } | { kind: AppKind } | { app: string; site?: string }

/** A link names an app only from the app's own site, never from any address a Bot gives. */
function ownSite(link: string, app: string) {
  if (!link || !safeWeb(link)) return
  const { protocol, hostname } = new URL(link)
  const own = hostname.toLowerCase().split('.').slice(-2)
  if (protocol === 'https:' && (app.length < 3 ? own[0] === app : own.join('').includes(app)))
    return 'https://' + hostname + '/'
}
export function appBrand(app: string, link = '', addresses: string[] = []): AppBrand | undefined {
  const plain = app
    .split(/ [—–-] | \(|, |: | from | via /i)[0]
    .trim()
    .toLowerCase()
  const name = (generic.has(plain) && inferred(link, addresses)) || plain
  if (!name) return
  if (Object.hasOwn(names, name)) return { slug: names[name] }
  if (Object.values(names).includes(name)) return { slug: name }
  if (Object.hasOwn(kinds, name)) return { kind: kinds[name] }
  // "Slack DM", "Gmail Work"
  const part = Object.keys(names).find((alias) => alias.length >= 4 && name.includes(alias))
  if (part) return { slug: names[part] }
  const compact = name.replace(/[^\p{L}\p{N}]/gu, '')
  return compact ? { app: compact, site: ownSite(link, compact) } : undefined
}

/** The app a question, alert or draft is about. A draft goes by its sender only, never by who receives it. */
export function cardBrand(card: Card): AppBrand | undefined {
  if (!['ask', 'alert', 'draft'].includes(card.kind)) return
  const d = card.data,
    to = record(d.reply_to)
  const from = string(d.from)
  if (card.kind === 'draft') return appBrand(word(d, 'app'), '', [from])
  return appBrand(word(d, 'app') || word(to, 'app'), card.link, [string(to.from), string(to.to), from])
}
