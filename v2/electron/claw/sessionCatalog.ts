import { record } from '../../src/shared/identity'
import { label, rows, safe, text, type Data } from './fields'
import { type Page } from './page'
import { agentOf, keyOf, sessionOf, sessionSource } from './sessions'

const limit = 300
export const sessionProject = (s: Data) =>
  text(s.repoName) ||
  text(record(s.worktree).repo) ||
  label(s, 'worktreePath', 'cwd', 'workspace').split('/').at(-1) ||
  ''
export const sessionGroup = (s: Data) => label(s, 'category', 'groupId', 'group')
export const stampTime = (raw: unknown) => {
  const num = typeof raw === 'number' ? raw : Date.parse(text(raw))
  return !Number.isFinite(num) ? 0 : num < 1e11 ? num * 1000 : num
}
export const wake = (s: Data) => stampTime(s.snoozedUntil ?? s.wakeAt)
export const archived = (s: Data) => s.archived === true || s.isArchived === true || s.status === 'archived'
export const pinned = (s: Data) => s.pinned === true || s.isPinned === true || !!s.pinnedAt
export const unread = (s: Data) => s.unread === true || Number(s.unreadCount) > 0 || !!s.markedUnreadAt
export const busy = (p: Page, s: Data) =>
  p.wire.sessionBusy?.(keyOf(s)) ||
  s.running === true ||
  s.isRunning === true ||
  s.hasActiveRun === true ||
  s.status === 'running' ||
  s.queued === true ||
  s.isQueued === true
export const background = (s: Data) => sessionSource(s, keyOf(s))
export const groupName = (d: Data) => label(d, 'name', 'id')
export const groupId = (d: Data) => label(d, 'id', 'name')
export async function sessionGroups(p: Page) {
  const data = await p.optional('sessions.groups.list')
  const raw = data?.groups ?? data?.items
  if (!Array.isArray(raw)) return
  if (raw.length > 1000) throw Error('This gateway has more groups than can be edited at once.')
  const all = raw.map((d) => (typeof d === 'string' ? { name: d } : record(d)))
  if (
    all.some(
      (d) =>
        !groupId(d) ||
        !groupName(d) ||
        safe(groupName(d)) !== groupName(d) ||
        safe(groupId(d)) !== groupId(d),
    ) ||
    new Set(all.map(groupId)).size !== all.length ||
    new Set(all.map(groupName)).size !== all.length
  )
    throw Error('The gateway returned an incomplete or duplicate group.')
  return all.sort(
    (a: Data, b: Data) => Number(a.position ?? a.order ?? 0) - Number(b.position ?? b.order ?? 0),
  )
}
export async function catalog(p: Page, agentId?: string, offset = 0) {
  const response = await p.call('sessions.list', {
    rowMode: 'compact',
    limit,
    includeGlobal: true,
    archived: 'all',
    includeDerivedTitles: true,
    includeLastMessage: true,
    ...(agentId ? { agentId } : {}),
    ...(offset ? { offset } : {}),
  })
  if (!Array.isArray(response.sessions)) throw Error('The gateway did not return a session list.')
  const items = rows(response.sessions).filter(
    (s) => sessionOf(keyOf(s), agentOf(s)) && (!agentId || agentId === agentOf(s)),
  )
  const next = Number(response.nextOffset) || offset + response.sessions.length
  return { items, next: response.hasMore === true && next > offset ? next : undefined }
}
export function identityOf(s: Data) {
  return JSON.stringify([keyOf(s), agentOf(s), s.sessionId, s.lifecycleRevision, s.createdAt, background(s)])
}
export async function current(p: Page, key: string, expected?: Data, forWrite = false) {
  const agentId = /^agent:([^:]+):/.exec(key)?.[1]
  if (!agentId || !sessionOf(key, agentId)) throw Error('Choose an agent session.')
  let offset = 0
  do {
    const page = await catalog(p, agentId, offset)
    const found = page.items.filter((row) => keyOf(row) === key)
    if (found.length === 1) {
      const s = found[0]
      if (expected && identityOf(s) !== identityOf(expected)) break
      if (forWrite && (busy(p, s) || s.readOnly === true))
        throw Error('Wait for this session to finish or check your write access.')
      return s
    }
    if (!page.next || found.length > 1) break
    offset = page.next
  } while (offset < 30000)
  throw Error('This session changed or is no longer available. Refresh Session workspace.')
}
export function checkSessionReply(d: Data, key: string, allowFork = false) {
  const keys = [text(d.key), text(d.sessionKey)].filter(Boolean)
  if (
    new Set(keys).size > 1 ||
    keys.some((k) => k !== key && (!allowFork || !sessionOf(k, key.split(':')[1]))) ||
    (d.agentId !== undefined && d.agentId !== null && d.agentId !== key.split(':')[1])
  )
    throw Error('The gateway returned a different session. Refresh Session workspace.')
}
export function revision(s: Data) {
  const agent = agentOf(s)
  return {
    key: keyOf(s),
    ...(agent ? { agentId: agent } : {}),
    ...(typeof s.sessionId === 'string' && s.sessionId.trim() ? { expectedSessionId: s.sessionId } : {}),
    ...(typeof s.lifecycleRevision === 'string' && s.lifecycleRevision.trim()
      ? { expectedLifecycleRevision: s.lifecycleRevision }
      : {}),
  }
}
