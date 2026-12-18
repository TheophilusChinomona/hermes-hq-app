import { millis, record, string } from '../../src/shared/identity'
import {
  at,
  date,
  label,
  lines,
  longField,
  parts,
  pick,
  rows,
  safe,
  strings,
  text,
  textField,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'
import { openChat } from './sessions'
import { openLink } from './wizard'
import { artifacts } from './artifacts'
import { runLink } from './audit'
import {
  archived,
  boardOf,
  cardList,
  cardTitle,
  checkCards,
  keyFor,
  prettyStatus,
  priorities,
  runFor,
  status,
  unchanged,
  version,
  work,
  type Work,
} from './workData'

const move = 'workboard.cards.move',
  update = 'workboard.cards.update'
const grant = 'write'
export const statuses = (values: string[]) => values.map((v) => [v, prettyStatus(v)] as [string, string])
function editable(d: Data) {
  return {
    title: cardTitle(d),
    notes: string(d.notes),
    agentId: text(d.agentId) || null,
    priority: text(d.priority) || 'normal',
    labels: strings(d.labels),
  }
}
function changes(v: Values) {
  return {
    title: v.title,
    notes: v.notes,
    agentId: v.agent || null,
    priority: v.priority,
    labels: lines(v.labels),
  }
}
function write(p: Page, d: Data, method: string, values: Data) {
  return p.call(method, { ...version(d), ...values }, grant)
}
async function apply(p: Page, d: Data, method: string, values: Data) {
  const now = (await work(p)).cards.find((item) => item.id === d.id)
  if (!now || archived(now) !== archived(d) || boardOf(now) !== boardOf(d))
    throw Error('This card moved or was removed. Refresh the board.')
  if (unchanged(d, now)) {
    await write(p, d, method, values)
    return method === move ? 'Card moved.' : 'Card saved.'
  }
  const requested = record(values.patch)
  const fields = method === move ? { status: values.status } : requested
  const format = (value: unknown) =>
    Array.isArray(value) ? strings(value).join(', ') : text(value) || 'Empty'
  return {
    notice: 'The card changed while you were editing. Your change has not been applied.',
    next: screen('Resolve card changes', (page) => {
      const server: Data = method === move ? { status: now.status } : editable(now)
      page.group(
        'Compare changes',
        Object.keys(fields)
          .filter((k) => format(fields[k]) !== format(server[k]))
          .flatMap((k) => [
            body('On gateway · ' + k, format(server[k])),
            body('Your edit · ' + k, format(fields[k])),
          ]),
      )
      page.group('Choose a version', [
        row(
          cardTitle(now),
          'Go back to keep the gateway version.',
          page.edit(
            'Apply my changes',
            method,
            [],
            parts('Replace the displayed fields on the current version of', cardTitle(now)),
            async () => {
              await checkCards(page, [now])
              await write(page, now, method, values)
              return { notice: 'Card updated.', next: 'back' }
            },
            {
              grant,
              danger: true,
              summarize: () => Object.entries(fields).map(([k, v]) => [k, safe(format(v), 128000)]),
            },
          ),
        ),
      ])
    }),
  }
}
function moveAction(p: Page, d: Data, choices: string[]) {
  const targets = choices.filter((s) => s !== status(d))
  if (!targets.length || archived(d)) return
  return p.edit(
    'Move card',
    move,
    [pick('target', 'Move to', statuses(targets))],
    parts('Move', cardTitle(d), 'From ' + prettyStatus(status(d))),
    (v) => apply(p, d, move, { status: v.target }),
    { grant },
  )
}
const start = 'workboard.cards.start'
function execution(p: Page, d: Data) {
  const id = text(d.id),
    sessionKey = keyFor(d),
    runId = runFor(d)
  const reason = cardTitle(d)
  if (archived(d)) return
  if (status(d) === 'running') {
    if (sessionKey && !p.can('chat.abort', grant)) return
    return p.edit(
      'Stop work',
      move,
      [],
      'Stop the active work and move ' + reason + ' to Review.',
      async () => {
        await checkCards(p, [d])
        if (sessionKey) {
          const result = await p.call('chat.abort', { sessionKey, ...(runId ? { runId } : {}) }, grant)
          if (result.aborted === false)
            throw Error('The gateway did not confirm the stop. Refresh to check the active run.')
        }
        try {
          await write(p, d, move, { status: 'review' })
          return 'Work stopped and moved to Review.'
        } catch (e) {
          if (!sessionKey) throw e
          throw Error('The stop was sent. Refresh to check the card before moving it to Review.')
        }
      },
      { grant, danger: true },
    )
  }
  if (['scheduled', 'done'].includes(status(d)) || at(d, 'metadata', 'claim')) return
  return p.edit(
    'Start work',
    start,
    [textField('provider', 'Provider', '', true), textField('model', 'Model', '', true)],
    parts('Start this card on the gateway', reason, d.agentId),
    async (v) => {
      await checkCards(p, [d])
      await p.call(
        start,
        { id, ...(v.provider ? { provider: v.provider } : {}), ...(v.model ? { model: v.model } : {}) },
        grant,
        30000,
      )
      return 'Work started.'
    },
    { grant, sensitive: true },
  )
}
export function tile(p: Page, d: Data, data: Work) {
  const m = record(d.metadata)
  return {
    ...row(
      cardTitle(d),
      parts(
        d.agentId,
        d.priority,
        ...strings(d.labels),
        archived(d) ? 'Archived' : '',
        m.stale ? 'Stale' : '',
        m.failureCount ? text(m.failureCount) + ' failures' : '',
      ),
      p.link('View card', cardDetail(text(d.id))),
    ),
    body: safe(d.notes, 380),
    completedAt: status(d) === 'done' ? millis(d.completedAt ?? d.updatedAt) : undefined,
    move: moveAction(p, d, data.statuses),
  }
}
function collaboration(p: Page, d: Data, data: Work) {
  const id = text(d.id)
  const other = data.cards.filter((it) => it.id !== id && !archived(it))
  const m = record(d.metadata)
  const reason = cardTitle(d)
  const comment = 'workboard.cards.comment',
    proof = 'workboard.cards.proof',
    link = 'workboard.cards.linkDependency'
  p.group('Discussion', [
    row(
      'Comments and evidence',
      '',
      p.edit(
        'Add comment',
        comment,
        [longField('comment', 'Comment')],
        'Post this comment on ' + reason + '.',
        async (v) => {
          await checkCards(p, [d])
          await p.call(comment, { id, body: v.comment.trim() }, grant)
          return 'Comment posted.'
        },
        { grant },
      ),
      p.edit(
        'Record proof',
        proof,
        [
          textField('label', 'Label'),
          textField('command', 'Command', '', true),
          textField('url', 'URL', '', true),
          longField('note', 'Note', '', true),
        ],
        'Record a passed check on ' + reason + '. Recording a command does not execute it.',
        async (v) => {
          await checkCards(p, [d])
          await p.call(
            proof,
            {
              id,
              label: v.label,
              status: 'passed',
              ...(v.command ? { command: v.command } : {}),
              ...(v.url ? { url: v.url } : {}),
              ...(v.note ? { note: v.note.trim() } : {}),
            },
            grant,
          )
          return 'Proof added.'
        },
        { grant },
      ),
      !!other.length &&
        p.edit(
          'Link dependency',
          link,
          [
            pick('direction', 'Relationship', [
              ['parent', 'This card depends on'],
              ['child', 'This card blocks'],
            ]),
            pick(
              'other',
              'Card',
              other.map((it) => [text(it.id), parts(cardTitle(it), it.id)]),
            ),
          ],
          reason,
          async (v) => {
            const item = other.find((it) => it.id === v.other)!
            await checkCards(p, [d, item])
            await p.call(
              link,
              v.direction === 'parent'
                ? { parentId: v.other, childId: id }
                : { parentId: id, childId: v.other },
              grant,
            )
            return 'Dependency linked.'
          },
          { grant },
        ),
    ),
    ...rows(m.comments).map((c) =>
      body(parts(c.author ?? c.actor ?? 'Operator', date(c.createdAt)), label(c, 'body', 'text')),
    ),
  ])
  p.group(
    'Evidence',
    rows(m.proof).map((d) =>
      body(
        parts(d.label, d.status),
        [text(d.command), text(d.note)].filter(Boolean).join('\n'),
        !!d.url && openLink(p, text(d.url), cardList, grant, 'Open evidence'),
      ),
    ),
  )
  p.group(
    'Links',
    rows(m.links).map((l) => {
      const found = data.cards.find((d) => d.id === l.targetCardId)
      return row(
        label(l, 'title', 'targetCardId', 'type'),
        parts(l.type, l.targetCardId),
        !!found && p.link('Linked card', cardDetail(text(found?.id))),
        !!l.url && openLink(p, text(l.url), cardList, grant, 'Open link'),
      )
    }),
  )
}
function history(p: Page, d: Data) {
  const m = record(d.metadata)
  p.group('Diagnostics', [
    !!m.claim && row('Claim', parts(at(m.claim, 'ownerId'), date(at(m.claim, 'lastHeartbeatAt')))),
    !!m.stale && row('No recent activity', text(at(m.stale, 'reason'))),
    ...strings(m.diagnostics).map((note) => row('Warning', note)),
    ...rows(m.diagnostics)
      .filter((it) => !!label(it, 'message', 'summary'))
      .map((item) => row(text(item.severity) || 'Warning', label(item, 'message', 'summary'))),
    ...rows(m.attempts).map((attempt, i) =>
      row('Attempt ' + (i + 1), parts(attempt.status, date(attempt.startedAt), attempt.error)),
    ),
    ...rows(m.workerLogs).map((log) => body(text(log.level) || 'Log', text(log.message))),
  ])
  p.group(
    'History',
    rows(d.events).map((ev) => row(prettyStatus(text(ev.kind)), parts(ev.toStatus, date(ev.at)))),
  )
}
function cardDetail(id: string) {
  return screen('Card details', async (p) => {
    const data = await work(p)
    const d = data.cards.find((c) => c.id === id)
    if (!d) throw Error('The card no longer exists. Return to the board.')
    const meta = record(d.metadata)
    const key = keyFor(d),
      runId = runFor(d)
    const title = cardTitle(d)
    const archivedNow = archived(d)
    const notes = string(d.notes)
    const archive = 'workboard.cards.archive',
      remove = 'workboard.cards.delete'
    p.group('Card', [
      row(
        title,
        parts(
          boardOf(d),
          archivedNow ? 'Archived' : '',
          prettyStatus(status(d)),
          d.priority,
          d.agentId,
          date(d.updatedAt),
          ...strings(d.labels),
        ),
        safe(notes, 128000) === notes &&
          safe(title, 2048) === title &&
          p.edit(
            'Edit card',
            update,
            [
              textField('title', 'Title', title),
              longField('notes', 'Notes', notes, true, undefined, 128000),
              textField('agent', 'Assigned agent', d.agentId, true),
              pick('priority', 'Priority', priorities, text(d.priority) || 'normal'),
              textField(
                'labels',
                'Labels',
                strings(d.labels).join(', '),
                true,
                'Separate labels with commas.',
              ),
            ],
            'Save your edits to ' + title + '.',
            (v) => apply(p, d, update, { patch: changes(v) }),
            { grant },
          ),
        moveAction(p, d, data.statuses),
        execution(p, d),
      ),
      !!notes && body('Notes', notes),
      (!!key || !!runId) &&
        row(
          'Execution',
          parts(at(d, 'execution', 'status'), key, runId, at(meta, 'automation', 'workspace')),
          !!key && openChat(p, { key }, cardList),
          runLink(p, runId),
          p.can('artifacts.list') &&
            p.link('Artifacts', artifacts({ sessionKey: key, runId, agentId: text(d.agentId) })),
        ),
    ])
    collaboration(p, d, data)
    const attachments = 'workboard.cards.attachments.list'
    if (p.can(attachments))
      await p.part('Attachments', async () => {
        const result = await p.call(attachments, { id })
        p.group(
          'Attachments',
          rows(result.attachments).map((a) =>
            row(label(a, 'fileName', 'id'), parts(a.mimeType, a.sizeBytes)),
          ),
        )
      })
    history(p, d)
    if (p.can(archive, grant) || p.can(remove, grant))
      p.group('Manage card', [
        row(
          title,
          '',
          p.edit(
            archivedNow ? 'Restore card' : 'Archive card',
            archive,
            [],
            (archivedNow ? 'Restore ' : 'Archive ') + title + '.',
            async () => {
              await checkCards(p, [d])
              await write(p, d, archive, { archived: !archivedNow })
              return { notice: archivedNow ? 'Card restored.' : 'Card archived.', next: 'back' }
            },
            { grant },
          ),
          p.edit(
            'Delete card',
            remove,
            [],
            'Permanently delete ' + title + ' and its history.',
            async () => {
              await checkCards(p, [d])
              await write(p, d, remove, {})
              return { notice: 'Card deleted.', next: 'back' }
            },
            { grant, danger: true },
          ),
        ),
      ])
  })
}
