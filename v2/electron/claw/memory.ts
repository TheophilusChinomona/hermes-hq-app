import { record, string } from '../../src/shared/identity'
import {
  at,
  label,
  numberField,
  parts,
  pick,
  rows,
  sentence,
  strings,
  text,
  textField,
  toggle,
  validKey,
  type Data,
  type Values,
} from './fields'
import { optionalConfig, patch, type Config } from './config'
import { body, row, screen, type Page } from './page'
import { installedPlugin } from './plugins'
import { memoryImport } from './migration'

export const slot = (base: Config) => text(at(base.value, 'plugins', 'slots', 'memory')) || 'memory-core'
const engineName = (id: string) => (id === 'none' ? 'Off' : id === 'memory-core' ? 'Built in' : id)
const healthMethod = 'doctor.memory.status'
const wrongAgent = (value: unknown, agentId: string) => value !== undefined && value !== agentId
const agentChanged = 'This section changed. Refresh and try again.'
export async function memoryHealth(p: Page) {
  let status: Data = {}
  if (p.can(healthMethod))
    await p.part('Memory health', async () => {
      status = await p.call(healthMethod, { agentId: p.profile })
      if (wrongAgent(status.agentId, p.profile)) throw Error(agentChanged)
      showHealth(p, status, true)
    })
  return status
}
function showHealth(p: Page, d: Data, probe: boolean) {
  const h = record(d.health),
    emb = record(d.embedding),
    runtime = record(d.embeddingRuntime)
  const detail = d.health
    ? parts(h.status, h.message)
    : d.searchRuntimeRegistered === false
      ? 'No search engine is registered'
      : parts(
          emb.checked !== true && !(emb.checked === undefined && emb.ok === true)
            ? 'Embeddings not checked'
            : emb.ok === false
              ? 'Embedding check failed'
              : emb.ok === true
                ? 'Embeddings ready'
                : 'Check incomplete',
          emb.cached === true ? 'Cached' : '',
          emb.error,
        )
  const broken = !!d.error || emb.ok === false || /error|fail|unhealthy/i.test(text(h.status))
  p.group('Memory health', [
    { ...row(
      'Memory search',
      parts(sentence(d.provider), detail, d.error, runtime.engine, runtime.backend, runtime.modelId, runtime.buildInfo),
      probe &&
        !d.health &&
        d.searchRuntimeRegistered !== false &&
        p.operation(
          'Check embeddings',
          healthMethod,
          [],
          'Check the embedding provider for ' + p.profile + '. This can contact the configured provider.',
          { agentId: p.profile, probe: true },
          {
            grant: 'write',
            timeout: 35000,
            done: (result) => {
              if (wrongAgent(result.agentId, p.profile)) throw Error(agentChanged)
              return {
                notice: 'Embedding check finished.',
                next: screen('Embedding check', (page) => showHealth(page, result, false)),
              }
            },
          },
        ),
      ),
      status: broken ? { label: 'Problem', tone: 'bad' } : emb.ok === true ? { label: 'Ready', tone: 'good' } : undefined,
    },
  ])
}
function preview(p: Page, hit: Data, name: string, first: number, last: number, source: string) {
  const r = record(hit.reference)
  const provider = !!(text(r.providerId) && text(r.id))
  if (
    provider
      ? !p.can('memory.get')
      : !p.can('agents.workspace.get') ||
        source !== 'memory' ||
        !(name === 'MEMORY.md' || /^memory\/(?!\.\.(?:\/|$)|.*\/\.\.(?:\/|$))[^\\\x00-\x1f]+$/.test(name))
  )
    return
  const reference: Data = { providerId: text(r.providerId), id: text(r.id) }
  for (const key of ['revision', 'fragment']) if (text(r[key])) reference[key] = text(r[key])
  return p.link(
    'Open source',
    screen(name, async (page) => {
      const agentId = page.profile
      const from = Math.max(1, first - 10)
      const d = provider
        ? await page.call('memory.get', { agentId, reference, from, lines: 250 })
        : await page.call('agents.workspace.get', { agentId, path: name })
      if (
        wrongAgent(d.agentId, agentId) ||
        (!provider && wrongAgent(at(d, 'file', 'agentId'), agentId))
      )
        throw Error(agentChanged)
      const raw = provider ? d.text : (at(d, 'file', 'content') ?? d.content)
      if (d.status === 'not_found' || typeof raw !== 'string')
        throw Error('This memory source is no longer available.')
      const start = provider ? Number(d.from) || from : 1
      const numbered = raw
        .split('\n')
        .map((line, i) => {
          const n = i + start
          return (first <= n && n <= last ? '› ' : '  ') + n + '  ' + line
        })
        .join('\n')
      page.group('Source', [
        row(
          name,
          parts(
            provider ? r.providerId : 'Workspace',
            first ? 'Match at line ' + first : '',
            d.truncated || numbered.length > 160000 ? 'Partial document' : '',
          ),
        ),
        body('Document', numbered),
      ])
    }),
  )
}
function search(v: Values, provider: boolean) {
  const minScore = Number(v.minimum)
  if (!Number.isFinite(minScore) || minScore < 0) throw Error('Enter a nonnegative minimum score.')
  return screen('Memory results', async (p) => {
    const params = {
      query: v.query,
      agentId: p.profile,
      maxResults: 30,
      ...(minScore > 0 ? { minScore } : {}),
    }
    const modern = { ...params, version: 2, ...(v.source !== 'all' ? { sources: [v.source] } : {}) }
    let result: Data
    const useV2 = provider || v.source !== 'all'
    try {
      result = await p.call('memory.search', useV2 ? modern : params, 'read', 25000)
    } catch (e) {
      if ((e as { code?: string })?.code !== 'INVALID_REQUEST') throw e
      result = await p.call('memory.search', useV2 ? params : modern, 'read', 25000)
    }
    if (wrongAgent(result.agentId, p.profile)) throw Error(agentChanged)
    const hits = rows(result.hits ?? result.results).filter(
      (h) =>
        !wrongAgent(h.agentId, p.profile) &&
        (v.source === 'all' || (text(h.source) || 'memory').toLowerCase() === v.source),
    )
    p.group('Search', [
      row(
        v.query,
        parts(
          hits.length === 1 ? '1 match' : hits.length + ' matches',
          result.providerId ?? result.provider,
          result.searchMode ?? result.coverage,
          result.stale ? 'Index is stale' : '',
          result.warning,
          result.action,
        ),
      ),
    ])
    p.group(
      'Matches',
      hits.map((hit, i) => {
        const citation = rows(hit.citations)[0] ?? {}
        const path =
          text(at(hit, 'reference', 'id')) ||
          label(hit, 'path', 'title') ||
          text(citation.label) ||
          'Match ' + (i + 1)
        const first = Number(hit.startLine ?? citation.startLine) || 0
        const last = Math.max(first, Number(hit.endLine ?? citation.endLine) || 0)
        const source = (text(hit.source) || 'memory').toLowerCase()
        return body(
          parts(
            path,
            source,
            typeof hit.score === 'number' && Number.isFinite(hit.score)
              ? 'Score ' + Number(hit.score.toPrecision(4))
              : hit.score !== undefined ? 'Score ' + text(hit.score) : '',
            hit.citation ?? citation.label,
            first ? 'Lines ' + first + '–' + last : '',
          ),
          label(hit, 'snippet', 'text', 'content', 'excerpt'),
          preview(p, hit, path, first, last, source),
        )
      }),
    )
  })
}
export async function memorySettings(p: Page) {
  const health = await memoryHealth(p)
  const base = await optionalConfig(p)
  let plugins: Data[] = []
  if (p.can('plugins.list'))
    await p.part('Memory plugins', async () => {
      const data = await p.call('plugins.list')
      plugins = rows(data.plugins ?? data.items).filter(
        (d) =>
          d.installed !== false &&
          validKey(text(d.id)) &&
          (['memory-core', 'active-memory', 'memory-wiki'].includes(text(d.id)) ||
            d.kind === 'memory' ||
            strings(d.kind).includes('memory')),
      )
    })
  if (p.can('memory.search'))
    p.group('Search', [
      row(
        'Search memory and sessions',
        'Filter by source or relevance, then inspect the matching lines.',
        p.link('Search memory', (v) => search(v, !!health.health), [
          textField('query', 'Search for'),
          pick('source', 'Source', [
            ['all', 'All sources'],
            ['memory', 'Memory'],
            ['sessions', 'Sessions'],
          ]),
          numberField('minimum', 'Minimum score', '', true),
        ]),
      ),
    ])
  if (base) {
    const current = slot(base)
    const ids = Array.from(
      new Set([
        current,
        'memory-core',
        ...plugins.map((d) => text(d.id)).filter((id) => !['memory-wiki', 'active-memory'].includes(id)),
        'none',
      ]),
    )
    const active = plugins.some((d) => d.id === 'active-memory')
    const prefs = record(at(base.value, 'plugins', 'entries', 'active-memory', 'config'))
    const citations = text(at(base.value, 'memory', 'citations')) || 'auto'
    p.group('Gateway preferences', [
      row(
        'Memory engine',
        engineName(current),
        patch(
          p,
          base,
          'Choose engine',
          'Change the memory engine for all agents.',
          [
            pick(
              'engine',
              'Engine',
              ids.map((id) => [id, engineName(id)]),
              current,
            ),
          ],
          (v) => ({ plugins: { slots: { memory: v.engine } } }),
        ),
      ),
      row(
        'Citations',
        parts(sentence(citations), active ? 'Active Memory: ' + (text(prefs.mode) || 'escalate') : ''),
        patch(
          p,
          base,
          'Memory preferences',
          'Change memory preferences for all agents.',
          [
            pick('citations', 'Show citations', ['auto', 'on', 'off'], citations),
            ...(active
              ? [
                  pick('mode', 'Active Memory', ['escalate', 'always', 'off'], text(prefs.mode)),
                  pick('query', 'Query context', ['recent', 'message', 'full'], text(prefs.queryMode)),
                  toggle('logging', 'Log Active Memory queries', prefs.logging),
                ]
              : []),
          ],
          (v) => ({
            memory: { citations: v.citations },
            ...(active
              ? {
                  plugins: {
                    entries: {
                      'active-memory': {
                        config: { mode: v.mode, queryMode: v.query, logging: v.logging === 'true' },
                      },
                    },
                  },
                }
              : {}),
          }),
        ),
      ),
    ])
  }
  p.group(
    'Memory plugins',
    plugins.map((d) =>
      row(
        label(d, 'name', 'id'),
        parts(d.enabled ? 'Enabled' : 'Disabled', d.version, d.description),
        p.link('Manage plugin', installedPlugin(string(d.id), label(d, 'name', 'id'))),
      ),
    ),
  )
  if (p.can('migrations.memory.plan', 'admin') || p.can('memory.sessionBackfill.preview', 'admin'))
    p.group('Import', [
      row(
        'Import memory',
        'Preview other tools and past conversations.',
        p.link('Open import', screen('Memory import', memoryImport)),
      ),
    ])
}
