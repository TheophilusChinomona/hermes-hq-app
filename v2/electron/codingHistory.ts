import { codingEvents, type CodingHistory } from '../src/shared/codingHistory'
import { record } from '../src/shared/identity'
import { GatewayHttpError, tooMuchData, type GatewayHttp } from './gatewayHttp'

const unavailable = 'Hermes could not confirm this chat’s history.'
const tooLarge = (error: unknown) => error instanceof GatewayHttpError && error.message === tooMuchData

/** The window gets only the recognized events, never the saved messages or tool output they came from. */
export async function codingHistory(
  http: GatewayHttp,
  { profile, id, started, limit }: { profile: string; id: string; started?: number; limit: number },
): Promise<CodingHistory> {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id))
    throw Error('Choose a saved project chat.')
  if (limit !== 120 && limit !== 500) throw Error('Refresh the session history.')
  if (started !== undefined && !(typeof started === 'number' && Number.isFinite(started)))
    throw Error('Refresh the session history.')
  for (let count: number = limit; ; count = Math.floor(count / 2)) {
    let page: Record<string, unknown>
    try {
      page = await http({
        profile,
        path: '/api/sessions/' + encodeURIComponent(id) + '/messages',
        includeDefaultProfile: true,
        largeToolOutput: true,
        query: { limit: String(count), order: 'latest', include_compacted: 'true', inline_images: 'false' },
      })
    } catch (error) {
      if (!tooLarge(error) || count <= 1) throw error
      continue
    }
    const pagination = record(page.pagination),
      rows = page.messages
    if (
      page.session_id !== id ||
      page.profile !== profile ||
      !Array.isArray(rows) ||
      rows.length > 500 ||
      (pagination.order !== undefined && pagination.order !== 'latest')
    )
      throw Error(unavailable)
    const fork = page.fork_after_row_id
    return {
      events: codingEvents(rows, {
        profile,
        id,
        started,
        ...(Number.isSafeInteger(fork) && Number(fork) > 0 && { forkAfter: Number(fork) }),
      }),
      // A page may come back short because hidden rows were dropped from it.
      partial:
        typeof pagination.has_more === 'boolean'
          ? pagination.has_more
          : typeof pagination.total === 'number'
            ? (typeof pagination.returned === 'number' ? pagination.returned : rows.length) < pagination.total
            : !!page.pagination && rows.length > 0 && rows.length * 2 >= count,
    }
  }
}
