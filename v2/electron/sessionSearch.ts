import type { TranscriptMessage } from '../vendor/hermes/gateway-contract.generated'
import { toMessages } from '../src/shared/messages'
import { foldVoiceTurns } from '../src/shared/voiceRecord'
import { messageWords } from '../src/shared/voiceMemo'
import type { Ops } from '../src/shared/types'
import { record, storedId, string } from '../src/shared/identity'
import { mergeHistory, mergeSession } from '../src/shared/sessionVisibility'
import { searchExcerpt, sessionMatchesText, type SessionMatch } from '../src/shared/sessionSearch'
import type { GatewayHttp } from './gatewayHttp'

type List = (request: Ops['sessions'][0]) => Promise<Ops['sessions'][1]>
const maxHits = 20

function visibleSessions(page: Ops['sessions'][1], profile: string, archived = false) {
  return page.sessions.filter(row => {
    const data = record(row)
    return !!storedId(row) && !data.hidden && (data.archived == null || data.archived === archived) &&
      (!data.profile || data.profile === profile) && (!data.profile_name || data.profile_name === profile)
  })
}

// Hermes pages saved chats separately from the unpaged live picker. Keep
// the stored cursor and fetch live chats only when opening or changing search.
export async function botHistory(list: List, { profile, query, cursor }: Ops['sessions'][0]) {
  const [stored, live] = await Promise.all([
    list({ profile, scope: 'stored', query, cursor }),
    cursor ? undefined : list({ profile, scope: 'live' }).catch(() => undefined),
  ])
  const active = live ? visibleSessions(live, profile).filter(row => !query || sessionMatchesText(row, query)) : []
  return { ...stored, sessions: mergeHistory([...visibleSessions(stored, profile), ...active]) }
}

// The index can cut a snippet inside a hidden thought, a command receipt
// or a tool call. Never send that fragment to a window, even when its role
// says assistant. Look for visible words in the same projection Chat uses.
async function verifiedExcerpt(service: GatewayHttp, profile: string, id: string, text: string, deadline: number) {
  const cursors = new Set<string>()
  let cursor = ''
  const newer: ReturnType<typeof toMessages> = []
  for (let page = 0; page < 6; page++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const history = await service({
      profile, path: '/api/sessions/' + encodeURIComponent(id) + '/messages',
      includeDefaultProfile: true, timeout: Math.min(remaining, 4500),
      query: { limit: '180', order: 'latest', include_compacted: 'true', inline_images: 'false',
        tool_preview_chars: '1', ...(cursor ? {before_cursor: cursor} : {}) },
    })
    if (history.session_id !== id || (history.profile && history.profile !== profile) ||
        (history.profile_name && history.profile_name !== profile) || !Array.isArray(history.messages))
      throw Error('Could not confirm this chat.')
    const messages = history.messages.slice(0,180).filter((raw): raw is TranscriptMessage => {
      const row = record(raw)
      return (row.role === 'user' || row.role === 'assistant') && (!row.profile || row.profile === profile)
        && (!row.profile_name || row.profile_name === profile)
    })
    const rows = toMessages(messages)
    // Include the newer edge of the next page for folded voice records.
    const publicRows = foldVoiceTurns([...rows,...newer], new Set(), new Set()).rows
    const current = new Set(rows)
    for (const message of publicRows.reverse()) {
      if (!current.has(message) || message.voiceTitle || message.commentary ||
          (message.role !== 'user' && message.role !== 'assistant')) continue
      const excerpt = searchExcerpt(messageWords(message), text)
      if (excerpt) return excerpt
    }
    const pagination = record(history.pagination)
    if (!pagination.has_more) return ''
    cursor = string(pagination.next_cursor)
    if (!cursor || cursors.has(cursor) || cursor.length > 4096) break
    cursors.add(cursor)
    newer.unshift(...rows)
    newer.splice(201)
  }
  throw Error('Only part of this chat could be searched.')
}

// The full-text endpoint may return archived, hidden, or superseded sessions.
// Only the current Bot's visible session index can establish an openable target.
export async function searchMessages(
  service: GatewayHttp,
  list: List,
  { profile, query, scope = 'stored', includeArchived = false }: Ops['searchMessages'][0],
): Promise<Ops['searchMessages'][1]> {
  if (typeof query !== 'string' || !query.trim() || query.length > 200)
    throw Error('Enter a search of up to 200 characters.')
  if (!['stored', 'pinned', 'unread', 'archived'].includes(scope) || typeof includeArchived !== 'boolean')
    throw Error('Choose a session list.')
  const text = query.trim()
  const [recent, live, response] = await Promise.all([
    list({ profile, scope }),
    scope === 'stored' ? list({ profile, scope: 'live' }).catch(() => undefined) : undefined,
    service({
      profile, path: '/api/sessions/search', includeDefaultProfile: true, timeout: 9000,
      query: { q: text, limit: String(maxHits) },
    }).catch(() => undefined),
  ])
  const visible = (page: Awaited<ReturnType<List>>, archived = scope === 'archived') =>
    visibleSessions(page, profile, archived).filter(row =>
      (scope !== 'pinned' || row.pinned === true) && (scope !== 'unread' || record(row).unread === true))
  const byId = new Map(visible(recent).map(row => [storedId(row), row]))
  for (const row of live ? visible(live) : []) {
    byId.set(storedId(row), mergeSession(byId.get(storedId(row)), row))
  }
  const local = [...byId.values()].filter(row => sessionMatchesText(row, text))
  const raw = response?.results
  let partial = (scope === 'stored' && !live) || !Array.isArray(raw)
  const hits = new Map<string, string>()
  const archivedIds = new Set<string>()
  for (const item of Array.isArray(raw) ? raw.slice(0, maxHits) : []) {
    const hit = record(item)
    const id = string(hit.session_id)
    if (!id || id.length > 200 || id.trim() !== id || /[\x00-\x1f]/.test(id) ||
        hit.hidden || hits.has(id) || (hit.id && hit.id !== id) ||
        (hit.archived && scope !== 'archived' && !(scope === 'stored' && includeArchived)) ||
        (hit.archived === false && scope === 'archived') ||
        (hit.profile && hit.profile !== profile) || (hit.profile_name && hit.profile_name !== profile) ||
        (hit.role && hit.role !== 'user' && hit.role !== 'assistant')) continue
    if (id === '.' || id === '..') continue
    if (hit.archived && scope !== 'archived') {
      // A live or visible replacement wins over a stale archive hit. Never
      // turn a current conversation into a one-click restore action.
      if (byId.has(id)) continue
      archivedIds.add(id)
    }
    hits.set(id, '')
  }
  if (archivedIds.size) {
    try {
      const page = await list({profile,scope:'archived'})
      for (const row of visible(page, true)) {
        const id = storedId(row)
        if (id && archivedIds.has(id)) byId.set(id, row)
      }
    } catch {
      partial = true
      for (const id of archivedIds) hits.delete(id)
    }
  }

  // The first page is usually enough. Bound additional ID checks for older
  // hits so a search cannot turn into an unbounded history scan.
  const pending = [...hits.keys()].filter(id => !byId.has(id))
  async function confirm() {
    while (pending.length) {
      const id = pending.shift()!
      try {
        const target = archivedIds.has(id) ? 'archived' : scope
        const rows = visible(await list({ profile, scope: target, query: id }), target === 'archived')
        const row = rows.find(candidate => storedId(candidate) === id)
        if (row) byId.set(id, row)
      } catch {
        partial = true
      }
    }
  }
  await Promise.all([confirm(), confirm()])
  const candidates = [...hits.keys()].filter(id => byId.has(id))
  const deadline = Date.now() + 9000
  async function verify() {
    while (candidates.length) {
      const id = candidates.shift()!
      try {
        const excerpt = await verifiedExcerpt(service,profile,id,text,deadline)
        hits.set(id,excerpt)
      } catch {
        partial = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, verify))
  const matches: SessionMatch[] = []
  for (const [id, excerpt] of hits) {
    const row = byId.get(id)
    if (row && (excerpt || sessionMatchesText(row, text))) matches.push({ row, excerpt, ...(archivedIds.has(id) || scope === 'archived' ? {archived:true} : {}) })
  }
  for (const row of local) {
    const id = storedId(row)
    if (id && !hits.has(id)) matches.push({ row, excerpt: '', ...(scope === 'archived' ? {archived:true} : {}) })
  }
  return { matches, partial }
}
