import { record, string } from '../src/shared/identity'
import { pluginOrigin } from '../src/shared/plugins'
import { pluginCategories, publisher, skillFile } from '../src/shared/market'
import { responseBytes } from './gatewayHttp'

export type Listing = {
  kind: 'Plugin' | 'Skill'
  name: string
  source: string
  identifier: string
  category: string
  tier: 'Official' | 'Certified' | 'Community'
  author: string
  description: string
  tags: string[]
  requirements: string[]
  featured: number
  stars?: number
  added: number
  updated: number
  version: string
  /** The exact commit Nous reviewed. */
  sha: string
  slug: string
  platforms: string[]
  requiresHermes: string
  keys: string[]
  docs: string
  /** Empty unless this process may read them. The window asks for them by listing, never by address. */
  readme: string
  image: string
}
type Market = { rows: Listing[]; unavailable: string[] }
type Chosen = { kind: Listing['kind']; identifier: string }
export type MarketOps = {
  marketplace: [{ refresh?: boolean }, Market]
  marketReadme: [Chosen, string]
  marketPicture: [Chosen, string]
}
// The catalogs moved with Hermes 1.1. The earlier address stays as a fallback.
const earlier = publisher
const catalogs = 'https://nousresearch.github.io/hermes-agent/docs/api'
const addresses = {
  page: ['https://hermesagent.com/marketplace?kind=skills', earlier + '/marketplace?kind=skills'],
  Skill: [catalogs + '/skills.json', earlier + '/docs/api/skills.json'],
  Plugin: [catalogs + '/plugins.json', earlier + '/docs/api/plugins.json'],
}
const publishers = new Set([...Object.values(addresses).flat()].map((address) => new URL(address).origin))
const MAX_REDIRECTS = 3
const words = (v: unknown, max = 180) =>
  string(v)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, max)
/** Paragraphs stay, and so does the disclosure that ends a long description. */
const prose = (v: unknown) =>
  string(v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, 40_000)
const labels = (v: unknown) =>
  Array.isArray(v)
    ? v
        .slice(0, 40)
        .map((s) => words(s, 80))
        .filter(Boolean)
    : []
const date = (s: unknown) => Date.parse(string(s)) || 0
const count = (s: unknown) => (Number.isSafeInteger(s) && Number(s) > 0 ? Number(s) : 0)
const skillSources = new Set([
  'built-in',
  'bundled',
  'optional',
  'official',
  'NVIDIA',
  'OpenAI',
  'HuggingFace',
  'Anthropic',
])
const https = (value: unknown) => {
  const url = URL.parse(string(value).trim())
  return url?.protocol === 'https:' &&
    url.hostname &&
    !url.username &&
    !url.password &&
    url.href.length <= 2048
    ? url
    : undefined
}
const readable = (url?: URL) => {
  if (!url || url.port) return ''
  const host = url.hostname
  return host === 'github.com' ||
    host === 'gitlab.com' ||
    host.endsWith('.githubusercontent.com') ||
    [...publishers].some((home) => new URL(home).hostname === host)
    ? url.href
    : ''
}
// Read only JSON values. The catalog never supplies scripts. Its pictures and READMEs are read here, from code hosts only.
export function skillsInPage(html: string) {
  const chunks: string[] = []
  for (const [, chunk] of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      chunks.push(JSON.parse(chunk))
    } catch {
      /* a broken chunk can be skipped */
    }
  }
  const rows: unknown[] = []
  const text = chunks.length ? chunks.join('') : html
  for (const [, entry] of text.matchAll(
    /(\{"name":"(?:[^"\\]|\\.)*"[^{}]*?"installIdentifier":"(?:[^"\\]|\\.)*"\})/g,
  )) {
    try {
      rows.push(JSON.parse(entry))
    } catch {
      /* incomplete entry */
    }
  }
  return rows
}
export function listings(input: unknown, kind: Listing['kind']): Listing[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>(),
    rows: Listing[] = []
  for (const value of input) {
    const r = record(value),
      name = words(r.name),
      plugin = kind === 'Plugin'
    const identifier = plugin
      ? pluginOrigin(r.name, true)
      : string(r.installIdentifier ?? r.identifier).trim()
    if (
      !name ||
      !identifier ||
      identifier.length > 1024 ||
      /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(identifier) ||
      seen.has(identifier)
    )
      continue
    let source = string(r.source)
    if (plugin) {
      try {
        const url = new URL(string(r.repo))
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) continue
        source = url.origin + url.pathname
      } catch {
        continue
      }
    } else if (!skillSources.has(source)) continue
    const cap = record(r.capabilities)
    seen.add(identifier)
    rows.push({
      kind,
      name,
      identifier,
      source: words(source, 500),
      category:
        words(
          plugin && Object.hasOwn(pluginCategories, string(r.category))
            ? pluginCategories[string(r.category)]
            : r.categoryLabel || r.category,
        ) || 'General',
      description: prose(r.description),
      author: words(plugin ? r.maintainer : r.author),
      tier: plugin
        ? r.tier === 'official'
          ? 'Official'
          : r.tier === 'verified' || r.tier === 'certified'
            ? 'Certified'
            : 'Community'
        : ['built-in', 'bundled', 'optional', 'official'].includes(source)
          ? 'Official'
          : 'Community',
      tags: labels(plugin ? cap.providesTools : r.tags),
      requirements: [
        ...labels(cap.requiresEnv),
        ...labels(r.platforms),
        ...(r.requiresHermes ? ['Hermes ' + words(r.requiresHermes)] : []),
      ],
      featured: count(r.featured),
      stars: typeof r.stars === 'number' ? count(r.stars) : undefined,
      added: date(r.addedAt),
      updated: date(r.updatedAt ?? r.addedAt),
      version: words(r.version, 80),
      sha: /^[a-f0-9]{7,64}$/i.test(string(r.sha)) ? string(r.sha) : '',
      slug: words(r.slug ?? r.docsPath, 500) || identifier,
      platforms: labels(r.platforms),
      requiresHermes: words(r.requiresHermes),
      keys: labels(cap.requiresEnv),
      docs: https(r.docsUrl)?.href ?? '',
      readme: readable(https(plugin ? r.readmeUrl : skillFile(identifier))),
      image: plugin ? readable(https(r.image)) : '',
    })
    if (rows.length >= 20000) break
  }
  return rows
}
async function download(address: string, mb: number) {
  const signal = AbortSignal.timeout(30000)
  let url = new URL(address)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const result = await fetch(url.href, {
      redirect: 'manual',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    })
    if (![301, 302, 303, 307, 308].includes(result.status))
      return (await responseBytes(result, mb * 1024 * 1024)).toString('utf8')
    await result.body?.cancel()
    url = new URL(result.headers.get('location') ?? '', url)
    // origin includes the scheme and port, so this also refuses plain HTTP.
    if (!publishers.has(url.origin) || url.username || url.password)
      throw Error('The catalog moved to an address HQ does not know.')
  }
  throw Error('The catalog redirected too many times.')
}
async function firstListing(urls: string[], mb: number, read: (text: string) => Listing[]) {
  for (const address of urls) {
    try {
      const found = read(await download(address, mb))
      if (found.length) return found
    } catch {
      /* try the next address */
    }
  }
  return []
}
/** A page's README or picture. Every hop must stay on a host the catalog may use. */
async function readPart(address: string, limit: number) {
  let next = readable(https(address))
  const signal = AbortSignal.timeout(20000)
  for (let hop = 0; next && hop < 4; hop++) {
    const result = await fetch(next, {
      redirect: 'manual',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    })
    const location = result.headers.get('location')
    if (result.status >= 300 && result.status < 400 && location) {
      await result.body?.cancel().catch(() => {})
      next = readable(https(URL.parse(location, next)?.href))
      continue
    }
    return responseBytes(result, limit)
  }
  throw Error('This address can’t be read here.')
}
function pictureType(data: Buffer) {
  const head = data.subarray(0, 12).toString('hex')
  return head.startsWith('89504e470d0a1a0a')
    ? 'png'
    : head.startsWith('ffd8ff')
      ? 'jpeg'
      : head.startsWith('47494638')
        ? 'gif'
        : /^52494646.{8}57454250/.test(head)
          ? 'webp'
          : ''
}
async function catalog(kind: Listing['kind']) {
  if (kind === 'Skill') {
    const found = await firstListing(addresses.page, 8, (text) => listings(skillsInPage(text), kind))
    if (found.length) return found
  }
  return firstListing(addresses[kind], kind === 'Skill' ? 96 : 16, (text) => listings(JSON.parse(text), kind))
}
// Public data only. Searches and installation profiles never leave the app on these requests.
export function marketCatalog() {
  const cache = new Map<Listing['kind'], { time: number; data: Listing[] }>()
  let pending: Promise<Market> | undefined
  const read = async (refresh: boolean) => {
    const unavailable: string[] = []
    const rows = await Promise.all(
      (['Plugin', 'Skill'] as const).map(async (kind) => {
        const last = cache.get(kind)
        if (last && !refresh && Date.now() - last.time < 6 * 3600000) return last.data
        const data = await catalog(kind).catch(() => [])
        if (data.length) {
          cache.set(kind, { time: Date.now(), data })
          return data
        }
        unavailable.push(kind + (last ? ' catalog is using a previous copy.' : ' catalog unavailable.'))
        return last?.data ?? []
      }),
    )
    return { rows: rows.flat(), unavailable }
  }
  const load = (q: { refresh?: boolean }) =>
    (pending ??= read(q.refresh === true).finally(() => {
      pending = undefined
    }))
  // The window names a listing. Its addresses come from the catalog this process read.
  const find = async (q: Chosen) => {
    const listed = () =>
      q && (['Plugin', 'Skill'] as const).includes(q.kind)
        ? cache.get(q.kind)?.data.find((row) => row.identifier === q.identifier)
        : undefined
    const row = listed() ?? (await load({}), listed())
    if (!row) throw Error('This listing is no longer in the catalog. Refresh it.')
    return row
  }
  return Object.assign(load, {
    readme: async (q: Chosen) => {
      const { readme } = await find(q)
      if (!readme) throw Error('This listing has nothing to read.')
      const data = await readPart(readme, 2 * 1024 * 1024).catch(() => {
        throw Error('Couldn’t load this page. Check your internet connection and try again.')
      })
      return data.toString('utf8')
    },
    picture: async (q: Chosen) => {
      const { image } = await find(q)
      if (!image) return ''
      const data = await readPart(image, 6 * 1024 * 1024)
      const type = pictureType(data)
      return type ? 'data:image/' + type + ';base64,' + data.toString('base64') : ''
    },
  })
}
