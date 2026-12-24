import type { SessionMutateResult } from '../vendor/hermes/gateway-contract.generated'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'

const unconfirmed = 'Hermes could not confirm compression. Refresh this chat before trying again.'
const line = (value: unknown) => maskSecrets(string(value).trim().slice(0, 1000)).replace(/\s+/g, ' ')

// Real Hermes returns status=noop for small transcripts. For committed
// changes it returns the new revision and a summary, sometimes no status.
export function compressionReceipt(result: SessionMutateResult, sid: string, revision: number) {
  const status = string(result.status).toLowerCase()
  const summary = record(result.summary)
  if (result.session_id !== sid || (result.operation && result.operation !== 'compress'))
    throw Error(unconfirmed)
  if (summary.blocked_by_data_policy) throw Error('This Bot’s data policy blocked compression.')
  if (summary.refused_would_grow)
    throw Error('Hermes kept the original context because the summary would be larger.')
  if (summary.aborted || ['aborted', 'cancelled', 'canceled'].includes(status)) {
    const reason = summary.aborted ? [summary.headline, summary.note].map(line).filter(Boolean) : []
    throw Error(reason.join('\n') || 'Compression stopped before completion.')
  }
  const noop = status === 'noop' || summary.noop === true
  const committed =
    result.operation === 'compress' && Number.isSafeInteger(result.revision) && result.revision! > revision
  if (status ? !['noop', 'ok', 'completed', 'compressed', 'success'].includes(status) : !committed && !noop)
    throw Error(unconfirmed)
  const headline = noop
    ? 'Hermes left the conversation unchanged.'
    : 'Hermes completed the compression request.'
  const detail = [summary.headline, summary.token_line, summary.note].map(line).filter(Boolean)
  if (summary.fallback_used) detail.push('Hermes used a fallback summary.')
  return { status: noop ? 'noop' : 'ok', notice: [headline, ...detail].join('\n') }
}
