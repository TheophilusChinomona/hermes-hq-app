import {
  brainPlugin,
  validBrainSource,
  validBrainSlug,
  validFactId,
  type GBrainData,
  type GBrainItem,
  type GBrainQuery,
} from '../src/shared/gbrain'
import { record, string } from '../src/shared/identity'
import { validProfile } from './connection'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from './gatewayHttp'

const root = '/api/plugins/' + brainPlugin
const list = (items: unknown) => (Array.isArray(items) ? items.slice(0, 100).map(record) : [])
const field = (value: unknown, max: number) => string(value).trim().slice(0, max)
function input(value: unknown, max: number) {
  const s = string(value).trim()
  if (!s || s.length > max || s.startsWith('-') || s.includes('\0'))
    throw Error('Enter up to ' + max + ' characters without a leading dash.')
  return s
}
function pages(items: unknown, bot = false): GBrainItem[] {
  return list(items).flatMap((r) => {
    const slug = string(r.slug),
      sourceId = string(r.source_id)
    if (
      !validBrainSlug(slug) ||
      (sourceId && !validBrainSource(sourceId)) ||
      (bot && (r.visibility === 'private' || r.readable_by || r.result_type === 'fact' || r.fact_id))
    )
      return []
    return [
      {
        slug,
        sourceId: sourceId || undefined,
        title: field(r.title, 300) || slug,
        text: field(r.snippet, 600),
        type: field(r.type, 80),
        date: field(r.updated_at, 48),
      },
    ]
  })
}
function facts(items: unknown, bot = false): GBrainItem[] {
  return list(items).flatMap((r) => {
    const text = field(r.fact, 2000)
    if (!text || (bot && r.visibility !== 'world')) return []
    return [
      {
        text,
        slug: '',
        title: field(r.entity, 160),
        type: field(r.kind, 60),
        id: string(r.id),
        sourceId: string(r.source_id) || undefined,
        visibility: string(r.visibility),
        provenance: field(r.provenance, 300),
        date: field(r.created_at, 48),
      },
    ]
  })
}
function empty(): GBrainData {
  return { ready: false, enabled: false, canSave: false, supportsAsk: false, results: [], facts: [] }
}
function status(r: Record<string, unknown>, locked: boolean): GBrainData {
  const ready = r.installed === true && r.ready === true
  const settings = record(r.settings),
    count = record(r.stats).total_pages
  const canSave = ready && !locked && r.supports_private_facts === true
  return {
    ...empty(),
    installed: r.installed === true ? true : r.installed === false ? false : undefined,
    ready,
    enabled: settings.enabled === true,
    autoRecall: settings.auto_recall === true,
    count: typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined,
    canSave,
    canCorrect: canSave && r.supports_fact_corrections === true,
    supportsAsk: r.supports_ask === true,
    error: ready
      ? undefined
      : r.installed === false
        ? 'Install GBrain on the computer running Hermes, then check again.'
        : 'Hermes could not read the GBrain database. Check initialization and access on the host.',
  }
}
type PluginList = { plugins: { key?: string | null; name: string; enabled: boolean }[] }
export function gbrainService(
  http: GatewayHttp,
  owner: (profile: string) => string | undefined,
  plugins: (profile: string) => Promise<PluginList>,
  locked: () => boolean,
) {
  return async (q: GBrainQuery): Promise<GBrainData> => {
    const { profile, action } = q
    if (typeof profile !== 'string' || !validProfile(profile) || profile === 'all')
      throw Error('Choose a connected Bot.')
    const id = owner(profile)
    if (!id) throw Error('Choose a connected Hermes Bot.')
    function current() {
      if (id !== owner(profile)) throw Error('The Bot changed. Reopen GBrain.')
    }
    async function request(
      path: string,
      options: Partial<Pick<HttpRequest, 'method' | 'query' | 'body' | 'timeout'>> = {},
    ) {
      current()
      if (options.method && locked()) throw Error('This connection is read-only.')
      const r = await http({
        profile,
        includeDefaultProfile: true,
        path: root + path,
        timeout: 40000,
        ...options,
      })
      current()
      if (r.ok === false) throw Error('GBrain could not complete this request. Check the host and try again.')
      return r
    }
    // Discovery must use the authenticated server route, not a local manifest.
    if (action === 'status') {
      try {
        return status(await request('/status'), locked())
      } catch (e) {
        if (e instanceof GatewayHttpError && e.status === 404)
          return { ...empty(), installed: false, error: 'Set up GBrain for this Bot.' }
        throw e
      }
    }
    const installed = (await plugins(profile)).plugins.find(
      (p) => p.name === brainPlugin || p.key === brainPlugin,
    )
    current()
    if (!installed?.enabled) {
      const error = installed ? 'GBrain is disabled for this Bot.' : 'Set up GBrain for this Bot.'
      throw Error(error)
    }
    if (action === 'pages' || action === 'facts' || action === 'ask') {
      const term = q.q === '' && action !== 'ask' ? '' : input(q.q, 1000)
      const path = action === 'ask' ? '/ask' : action === 'facts' ? '/facts' : term ? '/search' : '/pages'
      const query: Record<string, string> = { limit: action === 'ask' ? '8' : '30' }
      if (term) query.q = term
      if (path === '/search' || path === '/ask') query.mode = 'keyword'
      // /search and /facts are for the human reader. Never fall back to either for chat.
      const data = await request(path, { query })
      if (
        data.ok !== true ||
        !Array.isArray(path === '/pages' ? data.pages : path === '/facts' ? data.facts : data.results)
      )
        throw Error('GBrain returned an incomplete result. Check the plugin version.')
      return {
        ...empty(),
        ready: true,
        results: pages(path === '/pages' ? data.pages : data.results, action === 'ask'),
        facts: facts(data.facts, action === 'ask'),
        warning:
          Array.isArray(data.warnings) && data.warnings.length
            ? 'Some GBrain sources were unavailable.'
            : undefined,
      }
    }
    if (action === 'page') {
      if (
        !validBrainSlug(string(q.slug)) ||
        (q.sourceId !== undefined && !validBrainSource(string(q.sourceId)))
      )
        throw Error('Invalid GBrain page or source.')
      const query: Record<string, string> = {}
      if (q.sourceId) query.source_id = q.sourceId
      if (q.brief) query.brief = 'true'
      const path = '/pages/' + q.slug.split('/').map(encodeURIComponent).join('/')
      const data = await request(path, { query }).catch((error) => {
        if (!q.brief || !(error instanceof GatewayHttpError) || ![400, 422].includes(error.status)) throw error
        const { brief, ...full } = query
        return request(path, { query: full })
      })
      const [page] = pages([data])
      if (
        data.ok !== true ||
        !page ||
        page.slug !== q.slug ||
        (q.sourceId && page.sourceId && page.sourceId !== q.sourceId)
      )
        throw Error('GBrain could not verify this page. Refresh your search.')
      page.text = [...new Set([field(data.compiled_truth, 512000), field(data.content, 512000)])]
        .filter(Boolean).join('\n\n')
      return {
        ...empty(),
        ready: true,
        page,
        facts: facts(data.facts),
        brief: data.brief === true,
        links: pages(data.neighbors),
        backlinks: pages(data.backlinks),
        timeline: list(data.timeline).map((row) => ({
          date: field(row.date, 64),
          text: field(row.text, 4000),
        })),
        warning:
          Array.isArray(data.warnings) && data.warnings.length
            ? 'Some links or history could not be loaded.'
            : undefined,
      }
    }
    if (locked()) throw Error('This connection is read-only.')
    // Recheck capabilities at the write boundary. Legacy hosts can silently ignore visibility.
    const state = status(await request('/status'), locked())
    if (!state.ready) throw Error(state.error)
    if (action === 'recall') {
      if (typeof q.enabled !== 'boolean' || !state.enabled)
        throw Error('Allow this Bot to read GBrain first.')
      const r = await request('/settings', { method: 'PATCH', body: { auto_recall: q.enabled } })
      if (record(r.settings).auto_recall !== q.enabled) throw Error('The host did not confirm this setting.')
      return { ...state, autoRecall: q.enabled }
    }
    if (action !== 'save' && action !== 'correct') throw Error('Unknown GBrain request.')
    if (!state.canSave) throw Error('A writable connection and private fact support are required.')
    const fact = input(q.fact, 2000)
    const visibility = action === 'save' ? q.visibility : q.original.visibility
    if (visibility !== 'private' && visibility !== 'world') throw Error('Choose who can recall this fact.')
    let result
    if (action === 'correct') {
      const original = q.original
      if (!state.canCorrect || !validFactId(original.id) || !validBrainSource(string(original.sourceId)))
        throw Error('Refresh the fact before correcting it.')
      result = await request('/facts/' + original.id, {
        method: 'PATCH',
        body: {
          fact,
          visibility,
          source_id: original.sourceId,
          entity: field(original.title, 160),
          kind: field(original.type, 60) || 'fact',
        },
      })
    } else {
      result = await request('/facts', {
        method: 'POST',
        body: { fact, visibility, provenance: 'Hermes HQ' },
      })
    }
    if (result.ok !== true) throw Error('The host did not confirm the save. Check Facts before trying again.')
    return state
  }
}
