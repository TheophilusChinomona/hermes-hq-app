import { record, string } from '../src/shared/identity'
import { pluginOrigin } from '../src/shared/plugins'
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
}
type Market = { rows: Listing[]; unavailable: string[] }
export type MarketOps = { marketplace: [{ refresh?: boolean }, Market] }
const publisher = 'https://hermes-agent.nousresearch.com'
const words = (v: unknown, max = 180) =>
  string(v)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, max)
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
// Read only JSON values. Never load scripts, images or links supplied by the catalog.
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
      category: words(r.categoryLabel || r.category) || 'General',
      description: words(r.description, 1800),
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
    })
    if (rows.length >= 20000) break
  }
  return rows
}
async function download(path: string, mb: number) {
  const result = await fetch(publisher + path, {
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(30000),
  })
  return (await responseBytes(result, mb * 1024 * 1024)).toString('utf8')
}
async function catalog(kind: Listing['kind']) {
  if (kind === 'Skill') {
    try {
      const page = await download('/marketplace?kind=skills', 8)
      const found = listings(skillsInPage(page), kind)
      if (found.length) return found
    } catch {
      /* try the published JSON catalog */
    }
  }
  return listings(
    JSON.parse(
      await download(
        kind === 'Skill' ? '/docs/api/skills.json' : '/docs/api/plugins.json',
        kind === 'Skill' ? 96 : 16,
      ),
    ),
    kind,
  )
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
  return (q: { refresh?: boolean }) =>
    (pending ??= read(q.refresh === true).finally(() => {
      pending = undefined
    }))
}
