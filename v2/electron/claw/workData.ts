import { record } from '../../src/shared/identity'
import { isDeepStrictEqual } from 'node:util'
import type { ClawField } from '../../src/shared/clawTools'
import { at, label, rows, strings, text, textField, type Data } from './fields'
import type { Page } from './page'

export const cardList = 'workboard.cards.list'
export const priorities = ['low', 'normal', 'high', 'urgent']
const defaults = ['triage', 'backlog', 'todo', 'scheduled', 'ready', 'running', 'review', 'blocked', 'done']
export const cardTitle = (d: Data) => label(d, 'title', 'id')
export const boardTitle = (d: Data) => label(d, 'name', 'id')
export const boardOf = (d: Data) => text(at(d, 'metadata', 'automation', 'boardId') ?? d.boardId) || 'default'
export const boardArchived = (b: Data) => Number(b.archivedAt) > 0
export const archived = (d: Data) => Number(at(d, 'metadata', 'archivedAt')) > 0
export const status = (d: Data) => text(d.status) || 'todo'
export const prettyStatus = (s: string) =>
  s === 'todo' ? 'To do' : s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())
export const keyFor = (d: Data) =>
  text(d.sessionKey ?? at(d, 'execution', 'sessionKey') ?? at(d, 'metadata', 'sessionKey'))
export const runFor = (d: Data) => text(d.runId ?? at(d, 'execution', 'runId'))
export const version = (d: Data) => ({
  id: text(d.id),
  ...(typeof d.updatedAt === 'number' ? { expectedUpdatedAt: d.updatedAt } : {}),
})
export async function work(p: Page) {
  const result = await p.call(cardList)
  if (!Array.isArray(result.cards) || !Array.isArray(result.boards))
    throw Error('OpenClaw returned an incomplete Workboard. Refresh the boards.')
  const cards = result.cards.map(record).filter((d) => d && text(d.id))
  const boards = rows(result.boards).filter((d) => text(d.id))
  const list = Array.isArray(result.statuses)
    ? result.statuses.map((v) => (typeof v === 'string' ? v : text(at(v, 'id')))).filter(Boolean)
    : []
  const statuses = Array.from(new Set([...(list.length ? list : defaults), ...cards.map(status)]))
  return { cards, boards, statuses }
}
export type Work = Awaited<ReturnType<typeof work>>
// Labels already on cards, the most used first, offered beside the field.
export function labelField(cards: Data[], value = ''): ClawField {
  const counts = new Map<string, number>()
  for (const card of cards)
    for (const name of strings(card.labels).map((s) => s.trim()))
      if (!name.includes(',')) counts.set(name, (counts.get(name) ?? 0) + 1)
  return {
    ...textField('labels', 'Labels', value, true, 'Separate labels with commas.'),
    suggest: [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name]) => name),
  }
}
export async function checkBoard(p: Page, board: Data) {
  const latest = (await work(p)).boards.find((d) => d.id === board.id)
  if (
    !latest ||
    !['id', 'name', 'description', 'archivedAt', 'color', 'appearance', 'kind'].every((k) =>
      isDeepStrictEqual(board[k], latest[k]),
    )
  )
    throw Error('This board changed. Refresh the board before saving.')
}
export function unchanged(d: Data, latest: Data | undefined) {
  return (
    !!latest &&
    [
      'id',
      'updatedAt',
      'title',
      'notes',
      'agentId',
      'status',
      'priority',
      'labels',
      'runId',
      'sessionKey',
      'execution',
    ].every((k) => isDeepStrictEqual(d[k], latest[k])) &&
    boardOf(d) === boardOf(latest) &&
    archived(d) === archived(latest) &&
    isDeepStrictEqual(at(d, 'metadata', 'claim', 'ownerId'), at(latest, 'metadata', 'claim', 'ownerId'))
  )
}
export async function checkCards(p: Page, list: Data[]) {
  const latest = new Map((await work(p)).cards.map((d) => [d.id, d]))
  if (list.some((d) => !unchanged(d, latest.get(d.id))))
    throw Error('A selected card changed. Refresh the board to review it again.')
}
