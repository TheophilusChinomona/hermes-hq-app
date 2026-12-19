import { randomUUID } from 'node:crypto'
import { record } from '../../src/shared/identity'
import {
  at,
  checklist,
  label,
  lines,
  longField,
  parts,
  pick,
  rows,
  selected,
  strings,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { row, screen, type Page } from './page'
import {
  archived,
  boardArchived,
  boardOf,
  boardTitle,
  cardList,
  cardTitle,
  checkBoard,
  checkCards,
  prettyStatus,
  priorities,
  status,
  work,
  type Work,
} from './workData'
import { sessionBoard } from './workSessions'
import { statuses, tile } from './workCard'
import { chats } from './sessions'
import { installedPlugin } from './plugins'

const grant = 'write'
const upsert = 'workboard.boards.upsert',
  remove = 'workboard.boards.delete',
  archive = 'workboard.boards.archive'
const bulk = 'workboard.cards.bulk',
  create = 'workboard.cards.create',
  dispatch = 'workboard.cards.dispatch'
const templates = [
  ['blank', 'Blank', '', ''],
  ['bugfix', 'Bug fix', 'Fix ', 'Symptom\n\nCause\n\nAcceptance criteria\n\nProof\n'],
  ['docs', 'Documentation', 'Document ', 'Page\n\nChange\n\nSource\n'],
  ['release', 'Release', 'Release ', 'Scope\n\nVerification\n\nCloseout\n'],
  ['pr_review', 'PR review', 'Review PR ', 'Changed areas\n\nRisks\n\nProof\n'],
  ['plugin', 'Plugin', 'Plugin ', 'Scope\n\nConfiguration and docs\n\nTests\n'],
]
const all = '__all__'
function options(data: Work) {
  return data.boards.filter((d) => !boardArchived(d) && d.kind !== 'sessions')
}
export function boardId(name: string, ids: Set<string>) {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 74) || 'board-' + randomUUID().slice(0, 8)
  if (!ids.has(base)) return base
  for (let i = 2; i < 10000; i++) if (!ids.has(base + '-' + i)) return base + '-' + i
  throw Error('Choose another board name.')
}
function addBoard(p: Page, data: Work) {
  const fields = [
    textField('name', 'Board name'),
    pick('kind', 'Board type', [
      ['cards', 'Cards'],
      ['sessions', 'Sessions'],
    ]),
    longField('description', 'Description', '', true),
    textField('color', 'Accent color', '', true),
  ]
  const ids = new Set(data.boards.map((d) => text(d.id)))
  const suffix = randomUUID().slice(0, 8)
  const key = (name: string) => boardId(/[a-z0-9]/i.test(name) ? name : 'board-' + suffix, ids)
  return p.edit(
    'Create board',
    upsert,
    fields,
    'Create a shared board on this gateway.',
    async (v) => {
      const id = key(v.name)
      const now = await work(p)
      if (now.boards.some((b) => b.id === id))
        throw Error('A board with that ID was just created. Refresh and review the new name.')
      await p.call(
        upsert,
        {
          id,
          name: v.name,
          kind: v.kind,
          ...(v.description.trim() ? { description: v.description.trim() } : {}),
          ...(v.color ? { color: v.color } : {}),
        },
        grant,
      )
      return { notice: 'Board created.', next: boardScreen(id, v.name) }
    },
    { grant, summarize: (v) => [['Board ID', key(v.name)]] },
  )
}
function manageBoard(p: Page, b: Data) {
  const id = text(b.id),
    title = boardTitle(b),
    archived = boardArchived(b),
    color = b.color ?? at(b, 'appearance', 'color')
  p.group('Board settings', [
    row(
      title,
      parts(id, b.kind, b.description, archived ? 'Archived' : '', b.defaultWorkspace),
      p.edit(
        'Edit board',
        upsert,
        [
          textField('name', 'Name', title),
          longField('description', 'Description', text(b.description), true),
          textField(
            'color',
            'Accent color',
            color,
            true,
            'Leave blank to clear the accent.',
          ),
        ],
        'Change this shared board · ' + title,
        async (v) => {
          await checkBoard(p, b)
          const description = v.description.trim()
          const saved = await p.call(
            upsert,
            {
              id,
              name: v.name,
              description,
              ...(v.color ? { color: v.color } : color ? { clearAppearance: ['color'] } : {}),
            },
            grant,
          )
          return !description && at(saved, 'board', 'description')
            ? 'Board updated. This gateway kept the previous description. Enter new text to replace it.'
            : 'Board updated.'
        },
        { grant },
      ),
      p.edit(
        archived ? 'Restore board' : 'Archive board',
        archive,
        [],
        (archived ? 'Restore ' : 'Archive ') + title + '.',
        async () => {
          await checkBoard(p, b)
          await p.call(archive, { id, archived: !archived }, grant)
          return { notice: archived ? 'Board restored.' : 'Board archived.', next: 'back' }
        },
        { grant },
      ),
      id !== 'default' &&
        p.edit(
          'Delete board',
          remove,
          [],
          'Permanently delete ' + title + ' and its board settings.',
          async () => {
            await checkBoard(p, b)
            await p.call(remove, { id }, grant)
            return { notice: 'Board deleted.', next: 'back' }
          },
          { grant, danger: true },
        ),
    ),
  ])
}
function createCard(selected: string, template: string) {
  const [, name, title, notes] = templates.find(([id]) => id === template) || templates[0]
  return screen('New card', async (p) => {
    const data = await work(p)
    const boards = options(data)
    const list = await chats(p, 100)
    p.group('Card template', [
      row(
        name,
        'Use the starting text or replace it.',
        p.edit(
          'Create card',
          create,
          [
            textField('title', 'Title', title),
            longField('notes', 'Notes', notes, true),
            ...(boards.length
              ? [
                  pick(
                    'board',
                    'Board',
                    boards.map((b) => [text(b.id), boardTitle(b)]),
                    selected,
                  ),
                ]
              : []),
            pick('status', 'Status', statuses(data.statuses), 'todo'),
            pick('priority', 'Priority', priorities, 'normal'),
            textField('agent', 'Assigned agent', '', true),
            textField('labels', 'Labels', '', true, 'Separate labels with commas.'),
            ...(list.length
              ? [pick('session', 'Link conversation', [['-', 'No conversation'], ...list])]
              : []),
          ],
          'Create this card on the selected board.',
          async (v) => {
            if (v.board)
              await checkBoard(
                p,
                boards.find((b) => b.id === v.board)!,
              )
            const labels = lines(v.labels)
            await p.call(
              create,
              {
                title: v.title,
                status: v.status,
                priority: v.priority,
                ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
                ...(v.agent ? { agentId: v.agent } : {}),
                ...(v.board ? { boardId: v.board } : {}),
                ...(labels.length ? { labels } : {}),
                ...(v.session && v.session !== '-' ? { sessionKey: v.session } : {}),
                ...(template !== 'blank' ? { templateId: template } : {}),
              },
              grant,
            )
            return { notice: 'Card created.', next: 'back' }
          },
          { grant },
        ),
      ),
    ])
  })
}
function bulkEdit(p: Page, list: Data[], data: Work) {
  if (!list.length) return
  const field = checklist(
    'items',
    'Cards',
    list.map((d) => ({
      label: cardTitle(d),
      group: prettyStatus(status(d)),
      detail: parts(boardOf(d), d.agentId, d.priority, archived(d) ? 'Archived' : ''),
    })),
  )
  return p.edit(
    'Bulk actions',
    bulk,
    [
      field,
      pick('action', 'Action', [
        ['archive', 'Archive'],
        ['restore', 'Restore'],
        ...statuses(data.statuses).map(
          ([id, title]) => ['move-' + id, 'Move to ' + title] as [string, string],
        ),
      ]),
    ],
    'Apply this action to all selected cards.',
    async (v) => {
      const chosen = selected(field, v.items).map((i) => list[i])
      await checkCards(p, chosen)
      await p.call(
        bulk,
        {
          ids: chosen.map((d) => d.id),
          ...(v.action.startsWith('move-')
            ? { patch: { status: v.action.slice(5) } }
            : { archived: v.action === 'archive' }),
        },
        grant,
      )
      return 'Cards updated.'
    },
    { grant, sensitive: true },
  )
}
function dispatchCards(p: Page, id: string, name: string) {
  return p.operation(
    'Dispatch ready cards',
    dispatch,
    [],
    'Start eligible cards on ' + name + ', including cards hidden by filters.',
    id === all ? {} : { boardId: id },
    {
      grant,
      sensitive: true,
      done: (d) => {
        const counts = ['started', 'promoted', 'reclaimed', 'orchestrated', 'blocked'].flatMap((k) => {
          const a = d[k]
          return Array.isArray(a) && a.length ? [a.length + ' ' + k] : []
        })
        const problems = rows(d.startFailures)
        return (
          parts(
            ...counts,
            problems.length ? problems.length + ' failed' : '',
            ...problems.map((item) => label(item, 'error', 'reason')),
          ) || 'No cards were dispatched.'
        )
      },
    },
  )
}
function visible(d: Data, v: Values) {
  const m = record(d.metadata)
  if (archived(d) && v.archive !== 'true') return false
  if (v.agent && v.agent !== all && v.agent !== (text(d.agentId) || '-')) return false
  if (v.priority && v.priority !== all && v.priority !== d.priority) return false
  if (v.status && v.status !== all && v.status !== status(d)) return false
  const options = [
    v.stale === 'true' && !!m.stale,
    v.failure === 'true' &&
      (Number(m.failureCount) > 0 || !!(Array.isArray(m.diagnostics) && m.diagnostics.length)),
    v.missing === 'true' &&
      status(d) === 'done' &&
      [m.proof, m.artifacts, m.attachments].every((a) => !Array.isArray(a) || !a.length),
  ]
  if ([v.stale, v.failure, v.missing].includes('true') && !options.some(Boolean)) return false
  return (
    !v.query ||
    parts(cardTitle(d), d.notes, d.agentId, ...strings(d.labels))
      .toLowerCase()
      .includes(v.query.toLowerCase())
  )
}
function cards(p: Page, data: Work, id: string, title: string, v: Values = {}) {
  const allItems = data.cards.filter((d) => id === all || boardOf(d) === id)
  const list = allItems.filter((d) => visible(d, v))
  const agents = [...new Set(allItems.map((d) => text(d.agentId)).filter(Boolean))]
  p.group('Cards', [
    row(
      'Card filters',
      parts(
        list.length + (list.length === 1 ? ' card' : ' cards'),
        v.query,
        v.archive === 'true' ? 'Includes archived' : '',
      ),
      p.link('Filter cards', (next) => boardScreen(id, title, next), [
        textField('query', 'Find cards', v.query, true),
        pick('status', 'Status', [[all, 'All statuses'], ...statuses(data.statuses)], v.status),
        pick('agent', 'Assigned agent', [[all, 'All agents'], ['-', 'Unassigned'], ...agents], v.agent),
        pick('priority', 'Priority', [[all, 'All priorities'], ...priorities], v.priority),
        toggle('archive', 'Include archived cards', v.archive === 'true'),
        toggle('missing', 'Done without proof', v.missing === 'true'),
        toggle('stale', 'No recent activity', v.stale === 'true'),
        toggle('failure', 'Failures or diagnostics', v.failure === 'true'),
      ]),
      p.can(create, grant) &&
        p.link('New card', (v) => createCard(id, v.template), [
          pick(
            'template',
            'Starting point',
            templates.map(([key, title]) => [key, title]),
          ),
        ]),
      bulkEdit(p, list, data),
      dispatchCards(p, id, title),
      p.operation(
        'Refresh diagnostics',
        'workboard.cards.diagnostics.refresh',
        [],
        'Update card diagnostics across the gateway.',
        {},
        { grant, done: 'Diagnostics refreshed.' },
      ),
    ),
  ])
  for (const state of data.statuses) {
    if (v.status && v.status !== all && v.status !== state) continue
    p.lane(
      id,
      state,
      prettyStatus(state),
      list.filter((d) => status(d) === state).map((d) => tile(p, d, data)),
    )
  }
  p.refreshAfter = 8000
}
function boardScreen(id: string, title: string, v: Values = {}) {
  return screen(title, async (p) => {
    const data = await work(p)
    const board = data.boards.find((d) => d.id === id)
    if (id !== all && !board) throw Error('This board no longer exists. Return to Workboard.')
    if (board) manageBoard(p, board)
    if (board?.kind === 'sessions') await p.part('Sessions', () => sessionBoard(p, board))
    else cards(p, data, id, title, v)
  })
}
function boardRow(p: Page, d: Data) {
  return row(
    boardTitle(d),
    parts(
      d.kind,
      d.description,
      d.active !== undefined ? text(d.active) + ' active' : '',
      d.archived ? text(d.archived) + ' archived' : '',
      d.defaultWorkspace,
    ),
    p.link('Open board', boardScreen(text(d.id), boardTitle(d))),
  )
}
export async function workboard(p: Page) {
  if (p.can('plugins.list'))
    p.group('Setup', [
      row(
        'Workboard plugin',
        'Enable or manage Workboard on this gateway.',
        p.link('Workboard plugin', installedPlugin('workboard', 'Workboard')),
      ),
    ])
  if (!p.can(cardList)) return
  await p.part('Workboard', async () => {
    const data = await work(p)
    const names = data.boards.filter((d) => !boardArchived(d))
    const archived = data.boards.filter(boardArchived)
    p.group('Boards', [
      row(
        'All cards',
        'View cards from every board.',
        p.link('All cards', boardScreen(all, 'All cards')),
        addBoard(p, data),
      ),
      ...names.map((d) => boardRow(p, d)),
      !!archived.length &&
        row(
          'Archived boards',
          text(archived.length),
          p.link(
            'Archived boards',
            screen('Archived boards', async (page) => {
              page.group(
                'Archived boards',
                (await work(page)).boards.filter(boardArchived).map((d) => boardRow(page, d)),
              )
            }),
          ),
        ),
    ])
  })
}
