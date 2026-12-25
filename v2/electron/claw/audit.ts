import { record } from '../../src/shared/identity'
import { at, date, label, parts, pick, rows, text, textField, type Data } from './fields'
import { artifacts } from './artifacts'
import { body, row, screen, type Page } from './page'
import { save } from './transfers'
const method = 'audit.run.inspect'
const titles = (s: string) =>
  s.replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase()).replace(/^./, (c) => c.toUpperCase())
type Target = { runId?: string; executionId?: string }
function inspect(target: Target, decisionCursor = '', executionCursor = '') {
  return screen('Run inspector', async (p) => {
    const byExecution = !!target.executionId
    const id = target.executionId || target.runId
    if (!id) throw Error('Enter a run or execution ID.')
    const data = await p.call(method, {
      decisionLimit: 30,
      ...(byExecution
        ? { executionId: id }
        : { runId: id, executionLimit: 25, ...(executionCursor ? { executionCursor } : {}) }),
      ...(decisionCursor ? { decisionCursor } : {}),
    })
    const run = record(data.run)
    const identity = record(data.identity)
    const context = record(identity.context)
    const coverage =
      typeof data.coverage === 'string'
        ? data.coverage
        : Object.entries(record(data.coverage))
            .map(([k, v]) => parts(titles(k), v))
            .join(' · ')
    p.group('Execution', [
      row(
        parts(id, run.status),
        parts(
          run.toolName ?? run.tool,
          run.sessionLabel ?? run.sessionKey,
          date(run.recordedAt ?? run.occurredAt ?? run.startedAt),
          identity.state,
          coverage,
        ),
      ),
    ])
    p.group(
      'Identity',
      [
        'invoker',
        'representedSubject',
        'sponsor',
        'agentPrincipal',
        'agentDefinition',
        'runtimeInstance',
        'trustDomain',
        'ingress',
      ].map((k) => {
        const detail =
          text(context[k]) ||
          label(
            record(context[k]),
            'label',
            'principalReference',
            'domainReference',
            'runtimeReference',
            'definitionReference',
            'sourceReference',
            'kind',
            'value',
          )
        return !!detail && row(titles(k), detail)
      }),
    )
    const executions = rows(identity.candidates ?? data.executions)
    p.group(
      'Executions',
      executions.map((it) => {
        const executionId = label(it, 'executionId', 'id')
        if (!executionId || executionId === target.executionId) return
        return row(
          executionId,
          parts(it.agentId, it.status),
          p.link('Inspect execution', inspect({ executionId })),
        )
      }),
    )
    const decisions = rows(data.decisionDisplays)
    p.group(
      'Decisions',
      decisions.length
        ? decisions.map((d) =>
            body(
              parts(label(d, 'title', 'kind', 'action') || 'Decision', d.outcome ?? d.status),
              [label(d, 'summary', 'reason'), label(d, 'detail', 'evidence')].filter(Boolean).join('\n'),
            ),
          )
        : [row('No decisions recorded')],
    )
    const nextDecision = text(data.nextDecisionCursor),
      nextExecution = text(data.nextExecutionCursor)
    const summary = p.groups
      .map(
        (g) =>
          '## ' +
          g.title +
          '\n\n' +
          g.rows.map((r) => [r.title, r.detail, r.body].filter(Boolean).join('\n')).join('\n\n'),
      )
      .join('\n\n')
    const extra = [
      !!nextDecision &&
        nextDecision !== decisionCursor &&
        p.link('More decisions', inspect(target, nextDecision, executionCursor)),
      !byExecution &&
        !!nextExecution &&
        nextExecution !== executionCursor &&
        p.link('More executions', inspect(target, decisionCursor, nextExecution)),
      !!p.host.save &&
        p.edit(
          'Save summary',
          method,
          [],
          'Save the currently displayed run details and decisions as Markdown.',
          () => save(p, 'Run summary', Buffer.from(summary), 'md'),
          { grant: 'write' },
        ),
    ]
    if (extra.some(Boolean)) p.group('Run details', [row('More options', id, ...extra)])
  })
}
export function runLink(p: Page, runId: string) {
  return !!runId && p.can(method) && p.link('Inspect run', inspect({ runId }))
}
export function inspectRun(p: Page) {
  return (
    p.can(method) && p.link('Inspect run', (v) => inspect({ runId: v.runId }), [textField('runId', 'Run ID')])
  )
}
export function inspectLink(p: Page) {
  return (
    p.can(method) &&
    p.link('Find a run', (v) => inspect(v.kind === 'execution' ? { executionId: v.id } : { runId: v.id }), [
      pick('kind', 'Find by', [
        ['run', 'Run ID'],
        ['execution', 'Execution ID'],
      ]),
      textField('id', 'Identifier'),
    ])
  )
}
export function audit(filter: Data = {}, cursor = '') {
  return screen('Audit history', async (p) => {
    const params: Data = { limit: 60, ...filter, ...(cursor ? { cursor } : {}) }
    let result: Data | undefined
    let activity = true
    try {
      result = await p.optional('audit.activity.list', params)
    } catch (e) {
      if ((e as { code?: string })?.code !== 'UNKNOWN_METHOD') throw e
    }
    if (!result) {
      activity = false
      if (params.kind === 'message') delete params.kind
      result = await p.call('audit.list', params)
    }
    const items = rows(result.events ?? result.items)
    const next = text(result.nextCursor)
    const droppedMessage = !activity && filter.kind === 'message'
    const shownKind = droppedMessage ? '' : filter.kind
    p.group('Audit', [
      row(
        'Filter events',
        parts(
          shownKind || 'All kinds',
          filter.status || 'All statuses',
          droppedMessage ? 'Message filtering requires audit.activity.list' : '',
        ),
        p.link(
          'Filter events',
          (v) =>
            audit({
              ...(v.kind !== 'all' ? { kind: v.kind } : {}),
              ...(v.status !== 'all' ? { status: v.status } : {}),
            }),
          [
            pick(
              'kind',
              'Kind',
              [
                ['all', 'All kinds'],
                ['agent_run', 'Agent run'],
                ['tool_action', 'Tool action'],
                ...(activity ? ([['message', 'Message']] as [string, string][]) : []),
              ],
              text(shownKind) || 'all',
            ),
            pick(
              'status',
              'Status',
              ['all', 'started', 'succeeded', 'failed', 'cancelled', 'timed_out', 'blocked'],
              text(filter.status),
            ),
          ],
        ),
      ),
    ])
    p.group(
      'Events',
      items.length
        ? items.map((d) => {
            const runId = text(d.runId),
              sessionKey = text(d.sessionKey)
            return row(
              parts(d.toolName, d.direction, d.channel, label(d, 'action', 'kind', 'eventType'), d.status),
              parts(
                date(d.occurredAt ?? d.createdAt),
                d.outcome,
                d.durationMs !== undefined ? text(d.durationMs) + ' ms' : '',
                at(d, 'actor', 'type'),
                at(d, 'actor', 'id'),
                d.agentId,
                sessionKey,
                d.errorCode,
                d.reasonCode,
                d.failureStage,
                d.eventId ?? d.id,
              ),
              runLink(p, runId),
              !!(runId || sessionKey) &&
                p.can('artifacts.list') &&
                p.link('Artifacts', artifacts({ sessionKey, runId, agentId: text(d.agentId) })),
            )
          })
        : [row('No matching events')],
    )
    if (next && cursor !== next)
      p.group('History', [row('Earlier events', '', p.link('Earlier events', audit(filter, next)))])
  })
}
