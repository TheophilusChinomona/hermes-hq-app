import type * as W from '../vendor/hermes/gateway-contract.generated'
import { errorText, record, string } from '../src/shared/identity'
import type { Ops, SteerOutcome } from '../src/shared/types'
import { invalidParams } from './commandFiles'
import type { Hermes } from './gateway'

type Host = Pick<Hermes, 'client' | 'hasChat'>
const reopen = 'Open this conversation first.'
const cancelled = (outcome?: string | null) => outcome === 'cancelled' || outcome === 'canceled'
const reasonOf = (error: unknown) => {
  const { data, message } = record(error)
  return string(record(data).reason) || /\b[a-z]+(?:_[a-z]+)+\b/.exec(string(message))?.[0] || ''
}

// Cancel by the ID used in prompt.submit. An input Hermes has not seen yet comes back
// without an admission, and a later submit with the same ID never runs.
export async function withdrawSend(hermes: Host, q: Ops['withdrawSend'][0]): Promise<Ops['withdrawSend'][1]> {
  const { profile, sid, id } = q
  if (!sid || !id || typeof id !== 'string' || id.length > 256 || !hermes.hasChat(profile, sid)) throw Error(reopen)
  const client = hermes.client(profile)
  let receipt: W.AdmissionStatus
  try {
    receipt = await client.request<W.AdmissionStatus>('prompt.cancel', { session_id: sid, input_id: id })
  } catch (error) {
    if (invalidParams(error)) return 'unsupported'
    throw error
  }
  if (receipt?.ref?.session_id !== sid || hermes.client(profile) !== client)
    throw Error('Couldn’t confirm that this message was withdrawn. Check the chat.')
  if (receipt.status === 'terminal' && cancelled(receipt.outcome))
    return !receipt.admission_id || receipt.execution_generation == null ? 'withdrawn' : 'stopped'
  if (receipt.status === 'started' || receipt.outcome === 'interrupted') return 'stopped'
  return receipt.status === 'terminal' ? 'received' : 'unconfirmed'
}

// Hermes answers these before it touches the message, so the correction was not delivered.
const refused = new Set(['not_found', 'permission_denied', 'session_idle', 'steer_unavailable', 'unsupported_control',
  'profile_mismatch', 'runtime_draining', 'runtime_retired', 'stale_epoch', 'invalid_params'])
const evidence = (value: unknown): SteerOutcome | undefined =>
  value === 'consumed' || value === 'needs_confirmation' || value === 'unknown' ? value : undefined

export async function steerQueued(hermes: Host, q: Ops['steerQueued'][0]): Promise<Ops['steerQueued'][1]> {
  const { profile, sid, admission } = q
  if (!sid || !admission || !hermes.hasChat(profile, sid)) throw Error(reopen)
  const client = hermes.client(profile)
  try {
    await client.request('prompt.steer_queued', { session_id: sid, admission_id: admission })
    return { sent: true }
  } catch (error) {
    const reason = reasonOf(error)
    const words = errorText(error)
    const lost = reason === 'admission_started' || !refused.has(reason) &&
      (/time.*out|connection|closed|network|socket|disconnected|transport/i.test(words) || reason === 'storage_unavailable')
    if (!lost) throw error
    const known = /\bsteer_evidence=(\w+)/.exec(string(record(record(error).data).detail) + ' ' + words)?.[1]
    return { sent: false, error: words, outcome: evidence(known) }
  }
}

// Eight reads in just under five minutes, as in Hermes Desktop.
export const receiptWaits = [0, 2000, 5000, 15000, 30000, 60000, 90000, 90000]
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

// Reads only. A correction whose answer was lost is never sent again.
export async function steerReceipt(hermes: Host, q: Ops['steerReceipt'][0], wait = pause): Promise<SteerOutcome> {
  const { profile, sid, admission } = q
  if (!sid || !admission || !hermes.hasChat(profile, sid)) throw Error(reopen)
  for (const ms of receiptWaits) {
    if (ms) await wait(ms)
    let receipt: W.PromptReceiptResult
    try {
      receipt = await hermes.client(profile).request<W.PromptReceiptResult>('prompt.receipt',
        { session_id: sid, admission_id: admission })
    } catch (error) {
      if (record(error).code === -32601 || invalidParams(error)) return 'unsupported'
      continue
    }
    if (receipt?.admission_id !== admission || receipt.ref?.session_id !== sid) return 'unknown'
    if (receipt.status === 'queued' || receipt.status === 'started') continue
    if (receipt.status !== 'terminal') return 'unknown'
    if (receipt.outcome === 'interrupted') return evidence(receipt.steer_evidence) ?? 'unsupported'
    if (cancelled(receipt.outcome)) return 'cancelled'
    return ['steered', 'completed', 'failed'].includes(receipt.outcome ?? '') ? 'delivered' : 'unknown'
  }
  return 'unknown'
}
