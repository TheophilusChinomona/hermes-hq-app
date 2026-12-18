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
