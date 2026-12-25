import { setTimeout as delay } from 'node:timers/promises'
import { record, string } from '../../src/shared/identity'
import { chip, date, label, parts, pick, rows, sentence, strings, text, textField, type Data, type Values } from './fields'
import { body, row, screen, type Page } from './page'
import { memorySettings } from './memory'

const count = (obj: Data, key: string, noun: string) => {
  const n = Number(obj[key] ?? 0)
  return n.toLocaleString() + ' ' + (n === 1 ? noun.replace(/ies$/, 'y').replace(/s$/, '') : noun)
}
// The same, unless there are none.
const any = (obj: Data, key: string, noun: string) => (Number(obj[key]) > 0 ? count(obj, key, noun) : '')
const day = (v: unknown) => date(v) || text(v)
const noteNames: Record<string, string> = {
  claims: 'Claim',
  questions: 'Question',
  contradictions: 'Contradiction',
  candidateSignals: 'Candidate',
  correctionSignals: 'Correction',
  preferenceSignals: 'Preference',
}
const notes = (obj: Data, ...keys: string[]) =>
  keys.flatMap((k) => strings(obj[k]).map((s) => noteNames[k] + ': ' + s))
function document(lookup: string, title: string, fromLine = 1) {
  return screen(title, async (p) => {
    const data = await p.call(
      'wiki.get',
      { agentId: p.profile, lookup, fromLine, lineCount: 1000 },
      'read',
      45000,
    )
    if (typeof data.content !== 'string') throw Error('The wiki page is no longer available.')
    const first = Number(data.fromLine) || fromLine
    const last = first + Math.max(1, Number(data.lineCount) || data.content.split('\n').length) - 1
    const more = data.truncated === true || last < Number(data.totalLines)
    p.group('Wiki page', [
      row(
        text(data.title) || title,
        parts(data.path ?? lookup, sentence(data.kind), day(data.updatedAt), data.provenanceLabel),
      ),
      body(
        'Lines ' + first + '–' + last + (data.totalLines ? ' of ' + text(data.totalLines) : ''),
        data.content,
        more && last >= fromLine && p.link('Next lines', document(lookup, title, last + 1)),
      ),
    ])
  })
}
function item(p: Page, d: Data) {
  const lookup = label(d, 'pagePath', 'lookup', 'path', 'title')
  if (!lookup) return
  const title = text(d.title) || lookup
  const detail = [
    parts(
      sentence(d.corpus),
      sentence(d.kind),
      day(d.updatedAt),
      d.provenanceLabel,
      d.matchedClaimId,
      d.score !== undefined ? 'Score ' + text(d.score) : '',
      d.digestStatus,
      d.riskLevel ? text(d.riskLevel) + ' risk' : '',
    ),
    d.claimCount !== undefined
      ? parts(
          any(d, 'claimCount', 'claims'),
          any(d, 'questionCount', 'questions'),
          any(d, 'contradictionCount', 'contradictions'),
        )
      : '',
    d.userMessageCount !== undefined
      ? parts(
          count(d, 'userMessageCount', 'user messages'),
          count(d, 'assistantMessageCount', 'assistant messages'),
          ...strings(d.labels),
        )
      : '',
    string(d.snippet ?? d.summary),
    ...notes(
      d,
      'claims',
      'questions',
      'contradictions',
      'candidateSignals',
      'correctionSignals',
      'preferenceSignals',
    ),
    text(d.firstUserLine),
    text(d.lastUserLine),
  ]
    .filter(Boolean)
    .join('\n')
  return body(title, detail, p.can('wiki.get') && p.link('Read page', document(lookup, title)))
}
function search(v: Values) {
  return screen('Wiki results', async (p) => {
    const d = await p.call(
      'wiki.search',
      { agentId: p.profile, query: v.query, maxResults: 25, corpus: v.corpus, backend: v.backend },
      'read',
      45000,
    )
    const list = rows(d.items ?? d.results)
    p.group(v.query, list.length ? list.map((r) => item(p, r)) : [row('No matching pages')])
  })
}
async function clusters(p: Page, insights = false) {
  const method = insights ? 'wiki.importInsights' : 'wiki.overview'
  let d: Data = {}
  for (let i = 0; ; i++) {
    try {
      d = await p.call(method, { agentId: p.profile }, 'read', 50000)
      break
    } catch (e) {
      if (i >= 5 || (e as { code?: string })?.code !== 'WIKI_REBUILDING') throw e
      await delay(1000, undefined, { signal: p.signal })
    }
  }
  const list = rows(d.clusters)
  if (!insights)
    p.group('Overview', [
      row(
        parts(
          count(d, 'totalPages', 'pages'),
          any(d, 'totalClaims', 'claims'),
          any(d, 'totalQuestions', 'questions'),
          any(d, 'totalContradictions', 'contradictions'),
        ),
        parts(
          ...Object.entries(record(d.pageCounts))
            .filter(([, n]) => Number(n) > 0)
            .map(([kind, n]) => text(n) + ' ' + kind),
        ),
      ),
    ])
  if (!list.length || d.truncated)
    p.group('Pages', [
      row(
        list.length ? 'Partial results' : 'No pages yet',
        list.length ? 'Use search to find other pages.' : '',
      ),
    ])
  for (const cl of list) {
    const items = rows(cl.items)
    p.group(
      parts(
        label(cl, 'label', 'key'),
        cl.itemCount ?? items.length,
        insights
          ? parts(count(cl, 'highRiskCount', 'high risk'), count(cl, 'withheldCount', 'withheld'))
          : '',
      ),
      items.map((d) => item(p, d)),
    )
  }
}
function maintenance(p: Page) {
  const agentId = p.profile
  const action = (name: string, method: string, reason: string) =>
    p.operation(
      name,
      'wiki.' + method,
      [],
      reason + ' · ' + agentId,
      { agentId },
      {
        grant: 'write',
        timeout: 60000,
        done: (d) => {
          if (method === 'lint' || method === 'doctor') {
            const issues = rows(d.issues ?? d.fixes)
            const summary =
              method === 'lint'
                ? issues.length + ' issues'
                : d.healthy === true
                  ? 'Wiki is healthy'
                  : count(d, 'warningCount', 'warnings')
            return {
              notice: summary,
              next: screen(name, (page) => {
                page.group('Report', [
                  row(summary),
                  ...issues.map((it) =>
                    row(label(it, 'message', 'code'), parts(it.severity, it.category, it.path)),
                  ),
                ])
              }),
            }
          }
          return method === 'compile'
            ? parts(
                'Compiled the wiki',
                count(d, 'claimCount', 'claims'),
                (Array.isArray(d.updatedFiles) ? d.updatedFiles.length : 0) + ' files updated',
              )
            : name + ' completed.'
        },
      },
    )
  const options = [
    action('Initialize vault', 'init', 'Create the wiki vault'),
    action('Check vault', 'doctor', 'Run the wiki health check and review fixes'),
    action('Lint wiki', 'lint', 'Check wiki files for issues'),
    action('Compile wiki', 'compile', 'Rebuild the wiki and update generated files'),
    action('Import from memory', 'bridge.import', 'Sync memory artifacts into the wiki'),
  ]
  if (options.some(Boolean)) p.group('Maintenance', [row('Wiki tools', 'Set up, check and rebuild this agent’s wiki.', ...options)])
}
async function tools(p: Page) {
  const params = { agentId: p.profile }
  if (p.can('wiki.status'))
    await p.part('Vault', async () => {
      const d = await p.call('wiki.status', params, 'read', 45000)
      p.group('Vault', [
        row(
          text(d.vaultPath) || 'Wiki',
          parts(d.vaultExists === false ? 'Not initialized' : '', sentence(d.vaultMode), sentence(d.vaultScope), sentence(d.renderMode)),
        ),
        ...rows(d.warnings).map((w) => row('Warning', label(w, 'message', 'code'))),
      ])
    })
  maintenance(p)
  if (p.can('wiki.importRuns'))
    await p.part('Import history', async () => {
      const list = rows((await p.call('wiki.importRuns', { ...params, limit: 15 }, 'read', 30000)).runs)
      p.group(
        'Import history',
        list.length
          ? list.map((d) =>
              ({ ...row(
                sentence(d.importType) || 'Import',
                parts(
                  day(d.appliedAt),
                  count(d, 'conversationCount', 'conversations'),
                  count(d, 'createdCount', 'created'),
                  count(d, 'updatedCount', 'updated'),
                  count(d, 'skippedCount', 'skipped'),
                ),
              ), status: chip(d.status) }),
            )
          : [row('No imports yet')],
      )
    })
}
export async function wiki(p: Page) {
  if (
    ![
      'overview',
      'status',
      'search',
      'importInsights',
      'init',
      'compile',
      'doctor',
      'lint',
      'bridge.import',
      'importRuns',
    ].some((s) => p.wire.supports('wiki.' + s))
  ) {
    p.group('Wiki', [
      row(
        'Wiki is unavailable',
        'Check the Memory Wiki plugin on this gateway.',
        p.link('Memory settings', screen('Memory settings', memorySettings)),
      ),
    ])
    return
  }
  p.group('Browse', [
    p.can('wiki.search') &&
      row(
        'Search wiki',
        'Look for pages and matching claims.',
        p.link('Search wiki', (v) => search(v), [
          textField('query', 'Search for'),
          pick('corpus', 'Search in', [
            ['wiki', 'Wiki'],
            ['memory', 'Memory'],
            ['all', 'All'],
          ]),
          pick('backend', 'Index', [
            ['shared', 'Shared'],
            ['local', 'Local'],
          ]),
        ]),
      ),
    p.can('wiki.importInsights') &&
      row(
        'Import insights',
        'Digests, preferences, corrections and risk.',
        p.link(
          'Import insights',
          screen('Import insights', (page) => clusters(page, true)),
        ),
      ),
    row(
      'Wiki tools',
      'Vault, maintenance and recent imports.',
      p.link('Wiki tools', screen('Wiki tools', tools)),
    ),
  ])
  if (p.can('wiki.overview')) await p.part('Wiki overview', () => clusters(p))
}
