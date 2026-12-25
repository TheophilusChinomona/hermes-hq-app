import type * as W from '../../vendor/hermes/gateway-contract.generated'

/** The reply to stop so a chosen message goes next. Undefined when nothing runs any more. */
export function stoppedReply(live: Pick<W.CanonicalSnapshot, 'running' | 'pending'>) {
  const running = live.pending?.find((row) => row.status === 'started')?.admission_id
  if (running) return running
  if (live.running) throw Error('Hermes could not find the running reply. Stop it, then try again.')
}
