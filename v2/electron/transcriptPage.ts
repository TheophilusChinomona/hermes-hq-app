import { record } from '../src/shared/identity'
import type { GatewayHttp } from './gatewayHttp'
import type { StoredTranscriptResult } from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

/** Hermes marks the first page of a latest-first read as a reset. Only a
 * reset on a continuation invalidates pages already read by the caller. */
export async function readTranscriptPage(
  client: Pick<GatewayClient, 'request'>,
  sid: string,
  limit: number,
  cursor?: string,
): Promise<StoredTranscriptResult> {
  const page = await client.request<StoredTranscriptResult>('session.transcript', {
    session_id: sid,
    order: 'latest',
    limit,
    ...(cursor ? { cursor } : {}),
  })
  return { ...page, reset: !!cursor && page.reset }
}

// Standalone dashboards expose the same bounded display projection over HTTP.
// Never resume a chat (and take over its live requests) just to read a preview.
export async function dashboardTranscriptPage(
  source: GatewayHttp | undefined, profile: string, sid: string, limit: number, cursor?: string,
): Promise<StoredTranscriptResult> {
  const unavailable = 'Hermes could not confirm this chat’s history.'
  if (!source || !/^[A-Za-z0-9_-]{1,200}$/.test(sid) || !Number.isSafeInteger(limit) ||
      limit < 1 || limit > 500 || (cursor && cursor.length > 4096)) throw Error(unavailable)
  const page = await source({
    profile, path: '/api/sessions/' + encodeURIComponent(sid) + '/messages', includeDefaultProfile: true,
    query: { order: 'latest', limit: String(limit), include_compacted: 'true', inline_images: 'false',
      tool_preview_chars: '24000', ...(cursor && { before_cursor: cursor }) },
  })
  const pagination = record(page.pagination)
  const next = pagination.next_cursor
  if (page.session_id !== sid || page.profile !== profile || (page.profile_name && page.profile_name !== profile) ||
      !Array.isArray(page.messages) || page.messages.length > limit || pagination.order !== 'latest' ||
      pagination.returned !== page.messages.length || typeof pagination.has_more !== 'boolean' ||
      (pagination.has_more && (typeof next !== 'string' || !next || next.length > 4096 || next === cursor)))
    throw Error(unavailable)
  const rows = page.messages.map(value => {
    const row = record(value)
    if (typeof row.role !== 'string' || (row.profile && row.profile !== profile) ||
        (row.profile_name && row.profile_name !== profile) || (row.session_id && row.session_id !== sid) ||
        !Number.isSafeInteger(row.id) || Number(row.id) <= 0 || (row.row_id != null && row.row_id !== row.id))
      throw Error(unavailable)
    return { ...row, role: row.role, row_id: Number(row.id), row_kind: 'message' as const }
  })
  return { session_id: sid, rows, next_cursor: pagination.has_more ? String(next) : null, reset: false }
}
