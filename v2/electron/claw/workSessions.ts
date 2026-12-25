import { isDeepStrictEqual } from 'node:util'
import {
  at,
  date,
  safe,
  label,
  orderField,
  parts,
  pick,
  rows,
  selected,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { agentOf, isConversation, keyOf, openChat, people, sessionTitle } from './sessions'
import { row, screen, type Page } from './page'
import { boardTitle } from './workData'

const read = 'workboard.sessionsBoard.read'
const move = 'workboard.sessionsBoard.move'
const update = 'workboard.sessionsBoard.update'
export function columnData(c: Data) {
  return {
    id: text(c.id),
    label: label(c, 'label', 'id'),
    description: text(c.description),
    ...(c.color ? { color: c.color } : {}),
    ...(c.match !== undefined ? { match: c.match } : {}),
    ...(typeof c.fallback === 'boolean' ? { fallback: c.fallback } : {}),
  }
}
function columns(d: Data) {
  return rows(d.columns ?? at(d, 'board', 'sessions', 'columns'))
    .filter((c) => text(c.id))
    .map(columnData)
}
export async function sessionBoard(p: Page, board: Data, v: Values = { person: 'all', runs: 'false' }) {
  const boardId = text(board.id)
  const settings = {
    includePeople: true,
    ...(v.person === 'me'
      ? { involvingMe: true }
      : v.person !== 'all'
        ? { involvingProfileId: v.person }
        : {}),
  }
  const load = async () => p.call(read, { boardId, view: settings })
  const d = await load()
  const cols = columns(d)
  const fallback = cols.find((c) => c.fallback)?.id || cols.at(-1)?.id
  const colId = (s: Data) => text(s.columnId) || fallback
  const options = people(d)
  if (v.person !== 'all' && v.person !== 'me' && !options.some(([k]) => k === v.person))
    options.push([v.person, v.person])
  const agentKey = text(at(d, 'board', 'sessions', 'agentSessionKey'))
  const items = rows(d.sessions).filter((s) => keyOf(s) && (v.runs === 'true' || isConversation(s)))
  const arrange = orderField(
    'order',
    'Column order',
    cols.map((c, i) => ({ label: c.label, detail: 'Column ' + (i + 1) })),
    'Use the arrows to change their order.',
  )
  const make = (input: Values) => {
    const list = cols.map((col, i) => ({ ...col, label: input['label' + i], description: input['info' + i] }))
    if (list.some((c) => c.label.length > 60 || c.description.length > 400))
      throw Error('Use up to 60 characters for each label and 400 for its description.')
    return selected(arrange, input.order ?? arrange.initial!, true).map((i) => list[i])
  }
  const check = async () => {
    const fresh = await load()
    if (!isDeepStrictEqual(columns(fresh), cols))
      throw Error('Columns have changed. Refresh before continuing.')
    return fresh
  }
  p.group('Sessions', [
    row(
      'Session filters',
      parts(
        d.warning,
        agentKey,
        v.person === 'me' ? 'Involving me' : options.find(([id]) => id === v.person)?.[1],
        v.runs === 'true' ? 'Includes background runs' : '',
      ),
      p.link(
        'Filter sessions',
        (next) => screen(boardTitle(board), (page) => sessionBoard(page, board, next)),
        [
          pick('person', 'People', [['all', 'Everyone'], ['me', 'Involving me'], ...options], v.person),
          toggle('runs', 'Include scheduled and background runs', v.runs === 'true'),
        ],
      ),
      !!cols.length &&
        p.edit(
          'Edit columns',
          update,
          [
            ...(cols.length > 1 ? [arrange] : []),
            ...cols.flatMap((c, i) => [
              textField('label' + i, 'Column ' + (i + 1), c.label),
              textField('info' + i, 'Description ' + (i + 1), c.description),
            ]),
          ],
          'Change the column labels, descriptions and order. Existing match rules are preserved.',
          async (input) => {
            await check()
            await p.call(update, { boardId, patch: { columns: make(input) } }, 'write')
            return 'Columns updated.'
          },
          {
            grant: 'write',
            validate: (input) => {
              make(input)
            },
          },
        ),
      !!agentKey && openChat(p, { key: agentKey }, read),
    ),
  ])
  for (const col of cols) {
    const destinations = cols.filter((c) => c.id !== col.id).map((c) => [c.id, c.label] as [string, string])
    const cards = items
      .filter((s) => colId(s) === col.id)
      .map((s) => {
        const sessionKey = keyOf(s)
        const action = destinations.length
          ? p.edit(
              'Move session',
              move,
              [pick('target', 'Move to', destinations)],
              parts('Move', sessionTitle(s), boardTitle(board)),
              async (input) => {
                const current = rows((await check()).sessions).find((it) => keyOf(it) === sessionKey)
                if (!current || colId(current) !== col.id)
                  throw Error('This session moved. Refresh the board.')
                await p.call(move, { boardId, sessionKey, columnId: input.target }, 'write')
                return 'Session moved.'
              },
              { grant: 'write' },
            )
          : undefined
        const prs = rows(s.pullRequests).map((pr) => parts('#' + text(pr.number), pr.state))
        return {
          ...row(
            sessionTitle(s),
            parts(agentOf(s), s.run ?? s.status, s.source, date(s.lastActivityAt ?? s.updatedAt)),
            openChat(p, s, read),
          ),
          body: safe(parts(at(s, 'observerDigest', 'headline'), s.reason, ...prs)),
          move: action,
        }
      })
    p.lane(boardId, col.id, col.label, cards, col.description)
  }
  if (!cols.length) p.group('Columns', [row('No session columns yet')])
  p.refreshAfter = 8000
}
