import { isDeepStrictEqual } from 'node:util'
import { millis, record } from '../../src/shared/identity'
import { at, chip, count, date, dayName, label, parts, pick, rows, safe, sentence, text, textField, toggle, type Data, type Values } from './fields'
import { body, row, screen, type Page } from './page'
import { agentOf, isConversation, keyOf, openChat, people, sessionSource, sessionTitle } from './sessions'
import { artifacts } from './artifacts'
import { audit, inspectLink, inspectRun, runLink } from './audit'
import { ToolFeed } from './toolFeed'

const listMethod = 'sessions.list'
const recapMethod = 'sessions.activitySummary.ensure'
const suggestionMethod = 'taskSuggestions.list'
const base = {
  rowMode: 'compact',
  archived: 'all',
  includeGlobal: true,
  includeUnknown: true,
  includeDerivedTitles: true,
  limit: 100,
}
const filters = { range: 'week', person: '__all__', query: '', automations: 'false' }
const ranges: [string, string][] = [
  ['day', 'Last 24 hours'],
  ['week', 'Last 7 days'],
  ['month', 'Last 30 days'],
  ['all', 'All time'],
]
const active: Record<string, number> = { day: 1440, week: 10080, month: 43200 }
const stamp = (d: Data) =>
  Math.max(millis(d.lastActivityAt), millis(d.lastInteractionAt)) ||
  millis(d.updatedAt) ||
  millis(d.createdAt)
export function boundaries(range: string, now = new Date()) {
  const count = range === 'day' ? 25 : range === 'week' ? 8 : range === 'month' ? 31 : 12
  const start = new Date(now)
  if (range === 'day') start.setMinutes(0, 0, 0)
  else start.setHours(0, 0, 0, 0)
  if (range === 'all') start.setDate(1)
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = new Date(start)
    const offset = i - count + 1
    if (range === 'day') return t.getTime() + offset * 3600000
    if (range === 'all') return t.setMonth(t.getMonth() + offset)
    return t.setDate(t.getDate() + offset)
  })
}
function pulse(data: Data, sessions: Data[], range: string, edges: number[], filtered: boolean) {
  const stats = record(data.activityPulse)
  const buckets = stats.buckets ?? data.activityPulse
  const local = filtered || !Array.isArray(buckets) || buckets.length !== edges.length - 1
  const bars = edges.slice(0, -1).map((start, i) => {
    const time = new Date(start)
    const label =
      range === 'day'
        ? time.toLocaleString(undefined, { weekday: 'short', hour: 'numeric' })
        : time.toLocaleDateString(
            undefined,
            range === 'all' ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' },
          )
    const n = local
      ? sessions.filter((d) => stamp(d) >= start && stamp(d) < edges[i + 1]).length
      : Number(at(buckets[i], 'count') ?? at(buckets[i], 'sessions') ?? buckets[i])
    return { label, value: Number.isSafeInteger(n) && n >= 0 ? n : 0 }
  })
  const total = filtered ? sessions.length : (stats.sessions ?? sessions.length)
  const detail = parts(
    count(total, 'session'),
    local ? 'From the visible list' : '',
    !filtered && stats.started != null ? text(stats.started) + ' started' : '',
    !filtered && stats.people != null ? count(stats.people, 'person', 'people') : '',
    !filtered && stats.running != null ? text(stats.running) + ' running' : '',
    range === 'all' ? 'Last 12 months shown' : '',
  )
  return { ...row(ranges.find(([key]) => key === range)?.[1] || 'Activity', detail), bars }
}
function recaps(p: Page, sessions: Data[], name: string) {
  const batch = sessions
    .slice(0, 20)
    .map((d) => ({ key: keyOf(d), agentId: agentOf(d) }))
    .filter((d) => d.key && d.agentId)
  if (!batch.length) return
  return p.operation(
    name,
    recapMethod,
    [],
    'Generate session recaps on the gateway · ' + batch.length + ' selected.',
    { sessions: batch },
    {
      grant: 'write',
      done: (res) => {
        const entries = rows(res.sessions)
        if (!entries.length) return 'Recaps requested.'
        return {
          notice: 'Recaps requested.',
          next: screen('Session recaps', (page) => {
            page.group(
              'Recaps',
              entries
                .filter((d) => batch.some((b) => b.key === keyOf(d)))
                .map((d) => {
                  const summary = record(d.activitySummary)
                  return body(
                    parts(summary.headline ?? keyOf(d), summary.state),
                    label(summary, 'summary', 'text'),
                  )
                }),
            )
          }),
        }
      },
    },
  )
}
function session(p: Page, d: Data) {
  const key = keyOf(d),
    agentId = agentOf(d),
    source = sessionSource(d, key)
  const summary = record(d.activitySummary)
  const runId = text(at(d, 'observerDigest', 'runId') ?? d.runId)
  const hasImages = d.hasImages || Number(d.imageCount ?? at(d, 'artifactCounts', 'images')) > 0
  const words = [text(summary.headline), label(summary, 'summary', 'text') || label(d, 'lastMessagePreview', 'preview')]
    .filter((line, i, all) => line && all.indexOf(line) === i)
    .join('\n')
  const entry = row(
    sessionTitle(d),
    parts(
      '@' + agentId,
      source === 'OpenClaw' ? '' : sentence(source),
      d.gitBranch ?? d.branch,
      date(stamp(d)),
      summary.state && !['ready', 'complete', 'completed'].includes(text(summary.state).toLowerCase())
        ? 'Recap ' + text(summary.state).toLowerCase()
        : '',
    ),
    openChat(p, d),
    runLink(p, runId),
    p.can('artifacts.list') && p.link('Artifacts', artifacts({ sessionKey: key, agentId })),
    !!hasImages &&
      p.can('artifacts.list') &&
      p.link('Pictures', artifacts({ sessionKey: key, agentId }, true)),
    summary.canEnsure === true && recaps(p, [d], 'Request recap'),
  )
  return {
    ...entry,
    ...(words && { body: safe(words) }),
    ...(agentId && { bot: agentId }),
    status: chip(d.status),
  }
}
async function feed(p: Page, v: Values = filters) {
  const edges = boundaries(v.range)
  const params = {
    ...base,
    includeLastMessage: true,
    excludeSubagents: true,
    includeActivitySummary: true,
    activityPulseBoundaries: edges,
    sortBy: 'activity',
    includePeople: true,
    ...(active[v.range] ? { activeMinutes: active[v.range] } : {}),
    ...(v.query ? { search: v.query } : {}),
    ...(v.person === '__me__'
      ? { involvingMe: true }
      : v.person === '__all__'
        ? {}
        : { involvingProfileId: v.person }),
  }
  const d = await p.call(listMethod, params)
  if (!Array.isArray(d.sessions)) throw Error('No activity list returned.')
  const all = rows(d.sessions).filter((s) => keyOf(s))
  const list = v.automations === 'true' ? all : all.filter(isConversation)
  const missing = list.filter((s) => {
    const summary = record(s.activitySummary)
    return summary.canEnsure === true && !summary.summary && !summary.headline && !summary.text
  })
  const persons = people(d)
  if (!['__all__', '__me__'].includes(v.person) && !persons.some(([id]) => id === v.person))
    persons.push([v.person, v.person])
  p.group('Session activity', [
    pulse(d, list, v.range, edges, list.length !== all.length),
    row(
      'Filter sessions',
      parts(
        v.query,
        v.automations === 'true' ? 'Includes background runs' : 'Conversations only',
        v.person === '__me__' ? 'Involving me' : persons.find(([k]) => k === v.person)?.[1],
      ),
      p.link('Filter sessions', (next) => screen('Session activity', (page) => feed(page, next)), [
        textField('query', 'Search sessions', v.query, true),
        pick('range', 'Time range', ranges, v.range),
        pick('person', 'People', [['__all__', 'Everyone'], ['__me__', 'Involving me'], ...persons], v.person),
        toggle('automations', 'Include scheduled and background runs', v.automations === 'true'),
      ]),
      recaps(p, missing, 'Generate missing recaps'),
    ),
  ])
  if (!list.length) p.group('Sessions', [row('No matching conversations')])
  const group = new Map<string, Data[]>()
  for (const entry of list) {
    const day = dayName(stamp(entry))
    if (!group.has(day)) group.set(day, [])
    group.get(day)!.push(entry)
  }
  for (const [day, items] of group)
    p.group(
      day,
      items.map((d) => session(p, d)),
    )
}
function live(status = 'all', include = false, feed = new ToolFeed()) {
  return screen('Live activity', async (p) => {
    p.watch('sessions.changed')
    p.refreshAfter = 5000
    feed.attach(p)
    const inspect = inspectRun(p) || undefined
    p.feed = () => ({ id: feed.id, events: feed.events, inspect })
    const data = await p.call(listMethod, { ...base, activeOnly: true })
    feed.name(rows(data.sessions).map((d) => [keyOf(d), parts(agentOf(d), sessionTitle(d))] as const))
    const list = rows(data.sessions).filter(
      (d) =>
        keyOf(d) &&
        (include || isConversation(d)) &&
        (status === 'all' || text(d.status).toLowerCase() === status),
    )
    p.group('Live activity', [
      row(
        'Filter activity',
        parts(status === 'all' ? 'Every state' : sentence(status), include ? 'Includes background runs' : 'Conversations only'),
        p.link('Filter activity', (v) => live(v.status, v.include === 'true', feed), [
          pick('status', 'Status', ['all', 'running', 'done', 'error'], status),
          toggle('include', 'Include scheduled and background runs', include),
        ]),
      ),
    ])
    p.group('Active sessions', list.length ? list.map((d) => session(p, d)) : [row('No matching sessions')])
  })
}
async function tasks(p: Page) {
  const read = async () => rows((await p.call(suggestionMethod)).suggestions)
  const list = await read()
  p.group(
    'Suggested tasks',
    list.length
      ? list.map((d) => {
          const taskId = label(d, 'id', 'taskId')
          if (!taskId) return
          const title = label(d, 'title', 'id', 'taskId')
          const check = async () => {
            const now = (await read()).find((it) => label(it, 'id', 'taskId') === taskId)
            if (!isDeepStrictEqual(now, d)) throw Error('This suggestion changed. Refresh the list.')
          }
          return body(
            title,
            [parts(d.agentId && '@' + d.agentId, d.cwd, date(d.createdAt)), text(d.tldr), text(d.prompt)]
              .filter(Boolean)
              .join('\n'),
            p.edit(
              'Accept task',
              'taskSuggestions.accept',
              [
                pick('mode', 'Run in', ['worktree', 'local', 'cloud', 'session']),
                textField('cwd', 'Working directory', text(d.cwd).startsWith('/') ? d.cwd : '', true),
                textField('cloud', 'Cloud profile ID', '', true, 'Only used in cloud mode.'),
              ],
              parts('Start this task on the gateway', title, d.prompt),
              async (v) => {
                await check()
                const result = await p.call(
                  'taskSuggestions.accept',
                  {
                    taskId,
                    mode: v.mode,
                    ...(v.mode === 'cloud' && v.cloud ? { cloudProfileId: v.cloud } : {}),
                    ...(v.cwd ? { cwd: v.cwd } : {}),
                  },
                  'admin',
                  30000,
                )
                const key = keyOf(result)
                if (!key) return 'Task accepted.'
                return {
                  notice: 'Task accepted.',
                  next: screen('Accepted task', (page) =>
                    page.group('Task', [
                      row(title, key, openChat(page, { key, agentId: d.agentId }, suggestionMethod)),
                    ]),
                  ),
                }
              },
              {
                sensitive: true,
                validate: (v) => {
                  if (v.cwd && !v.cwd.startsWith('/')) throw Error('Enter an absolute working directory.')
                },
              },
            ),
            p.edit(
              'Dismiss task',
              'taskSuggestions.dismiss',
              [textField('reason', 'Reason', '', true)],
              'Dismiss ' + title + '.',
              async (v) => {
                await check()
                await p.call(
                  'taskSuggestions.dismiss',
                  { taskId, ...(v.reason ? { reason: v.reason.slice(0, 1024) } : {}) },
                  'write',
                )
                return 'Suggestion dismissed.'
              },
              { grant: 'write' },
            ),
          )
        })
      : [row('No suggestions yet')],
  )
}
export async function activity(p: Page) {
  const tools = [
    p.can(listMethod) && p.link('Live activity', live()),
    (p.can('audit.activity.list') || p.can('audit.list')) && p.link('Audit history', audit()),
    inspectLink(p),
    p.can(suggestionMethod) && p.link('Task suggestions', screen('Task suggestions', tasks)),
    p.can('artifacts.list') &&
      p.link(
        'Find artifacts',
        (v) =>
          artifacts({ sessionKey: v.sessionKey, runId: v.runId, agentId: v.agentId }, v.images === 'true'),
        [
          textField('sessionKey', 'Session key', '', true, 'Enter a session key or run ID.'),
          textField('runId', 'Run ID', '', true),
          textField('agentId', 'Agent ID', '', true),
          toggle('images', 'Pictures only'),
        ],
      ),
  ]
  if (tools.some(Boolean))
    p.group('Gateway', [row('Activity tools', 'Inspect work across this gateway.', ...tools)])
  if (p.can(listMethod)) await p.part('Session activity', () => feed(p))
}
