import { fill } from './modelFallback'
import { uiText } from './localization'

export type RestartPhase =
  { kind: 'idle' | 'running' | 'stalled' | 'untracked' | 'done' } | { kind: 'failed'; reason: string }
type Status = { lost?: boolean; running: boolean; code?: number; reason: string; lines: string[] }
export const restartBusy = ({ kind }: RestartPhase) => kind === 'running' || kind === 'stalled'
/** After this long it is still followed, and says so. */
export const restartPatience = 90_000

/** What one look at the gateway means. No answer is expected while it restarts. */
export function restartStep(status: Status | undefined, seen: boolean, waited: number): RestartPhase {
  // The new process no longer knows the run that replaced the old one. That is the restart, once it was seen.
  if (status?.lost) return { kind: seen ? 'done' : waited > restartPatience ? 'stalled' : 'running' }
  if (status?.reason) return { kind: 'untracked' }
  // Not running and no result, before it was ever seen running, is a restart the gateway has not noted yet.
  if (status && !status.running && (status.code !== undefined || seen))
    return (status.code ?? 0) === 0
      ? { kind: 'done' }
      : { kind: 'failed', reason: status.lines.at(-1) || uiText('The gateway didn’t restart.') }
  return { kind: waited > restartPatience ? 'stalled' : 'running' }
}
export function restartWords(phase: RestartPhase) {
  switch (phase.kind) {
    case 'running':
      return uiText('Restarting…')
    case 'stalled':
      return uiText('Still restarting. This page updates when your gateway is back.')
    case 'untracked':
      return uiText(
        'Restart sent. This Hermes doesn’t report a restart’s progress, so it can’t be followed here.',
      )
    case 'done':
      return uiText('Gateway Restarted')
    case 'failed':
      return phase.reason
    default:
      return ''
  }
}
export const restartNote = (detail?: string) =>
  detail
    ? fill('Restart your gateway to use this change (%@).', detail)
    : uiText('Restart your gateway to use this change.')
