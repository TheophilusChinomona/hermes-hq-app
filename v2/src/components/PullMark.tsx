import { CircleCheck, CircleX } from 'lucide-react'
import { language, uiText } from '../shared/localization'
import { leadPull, waitingPulls, type PullState, type PullStatus } from '../shared/pullStatus'

// “Open” is also a command elsewhere, so its translation has a key of its own.
export const stateWord = (state: PullState) =>
  state === 'open' && language === 'en'
    ? 'Open'
    : uiText(
        {
          none: 'No PR yet',
          draft: 'Draft',
          open: 'PR is open',
          merged: 'Merged',
          closed: 'Closed',
          unknown: 'PR status unknown',
        }[state],
      )

function stateLabel({ state, number }: { state: PullState; number?: number }) {
  return stateWord(state) + (number && state !== 'none' && state !== 'unknown' ? ' #' + number : '')
}
/** “Open #12, 1 more not merged”. Read aloud with the row's mark and shown on hover. */
export function pullSummary(pull: PullStatus) {
  const waiting = waitingPulls(pull)
  if (pull.state === 'unknown' && pull.reason === 'unavailable')
    return uiText('Couldn’t reach the gateway to check pull request status.')
  if (pull.state === 'unknown' && pull.reason === 'unsupported')
    return uiText('Pull request tracking needs the HQ add-on.')
  if ((pull.state === 'draft' || pull.state === 'open') && !pull.manual)
    return stateLabel(pull) + (waiting > 1 ? `, ${waiting - 1} ${uiText('more not merged')}` : '')
  return stateLabel(pull) + (waiting ? `, ${waiting} ${uiText('not merged')}` : '')
}

/** The coding row's line under its title: “PR #12 · Checks failed”. Empty when there is nothing to say. */
export function pullLine(pull: PullStatus | undefined, failing: boolean) {
  if (!pull || pull.state === 'none' || pull.state === 'unknown') return ''
  const name = pull.number ? 'PR #' + pull.number : uiText('Pull request')
  if (pull.state === 'draft') return name + ' ' + uiText('is still a draft')
  if (pull.state === 'merged') return name + ' ' + uiText('merged')
  if (pull.state === 'closed')
    return name + ' ' + uiText(pull.manual ? 'marked closed' : 'closed without merging')
  const { checks, size } = pull
  const state = failing
    ? 'Checks failed'
    : checks && (checks.state === 'running' || checks.running)
      ? 'Checks running'
      : checks?.state === 'passed' && checks.passed
        ? 'Checks passed'
        : 'Checks unknown'
  return [name, uiText(state), size && `+${size.additions} −${size.deletions}`].filter(Boolean).join(' · ')
}

// The iPhone's small branch drawings. The shape tells the states apart without color.
const nodes =
  'M5.2 3a1.7 1.7 0 1 1-3.4 0a1.7 1.7 0 0 1 3.4 0M5.2 13a1.7 1.7 0 1 1-3.4 0a1.7 1.7 0 0 1 3.4 0M3.5 5v6'
const target = 'M13.7 13a1.7 1.7 0 1 1-3.4 0a1.7 1.7 0 0 1 3.4 0'
const shapes: Record<PullState, string[]> = {
  none: [nodes, 'M13.7 3a1.7 1.7 0 1 1-3.4 0a1.7 1.7 0 0 1 3.4 0M12 5Q12 8 3.8 8'],
  merged: [nodes, target, 'M12 11Q12 8 3.8 8M6.4 5.6L3.8 8L6.4 10.4'],
  open: [nodes, target, 'M12 11V6Q12 3.5 9 3.5M9.5 1.5L7.5 3.5L9.5 5.5'],
  draft: [nodes, target, 'M9.5 1.5L7.5 3.5L9.5 5.5'],
  closed: [nodes, target, 'M9.4 2.2L13.4 6.2M13.4 2.2L9.4 6.2M12 8.8V11'],
  unknown: [
    'M14.5 8a6.5 6.5 0 1 1-13 0a6.5 6.5 0 0 1 13 0',
    'M5.9 6.2C6.2 3.8 10.8 4.2 9.8 6.6Q8 8 8 9M8 11.4v.01',
  ],
}
export function PullGlyph({ state }: { state: PullState }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={13}
      height={13}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[state].map((path) => (
        <path key={path} d={path} />
      ))}
      {state === 'draft' && <path d="M12 11V6Q12 3.5 9 3.5" strokeDasharray="1 2.4" />}
    </svg>
  )
}

export function PullMark({
  pull,
  ready,
  failing,
  label,
  title,
  open,
}: {
  pull: PullStatus
  ready: boolean
  failing: boolean
  label: string
  title: string
  open: () => void
}) {
  const { state, more, ...lead } = leadPull(pull)
  const number = lead.number ?? (ready || failing ? pull.number : undefined)
  const failed = Math.max(1, pull.checks?.failed ?? 1)
  const words = failing
    ? [number && '#' + number, failed + ' ' + uiText('failed')].filter(Boolean).join(' · ')
    : number
      ? '#' + number
      : ''
  return (
    <button
      type="button"
      className="pull-mark"
      data-state={ready ? 'ready' : failing ? 'failing' : state}
      aria-label={label}
      title={title}
      onClick={open}
    >
      {ready ? (
        <CircleCheck size={13} aria-hidden="true" />
      ) : failing ? (
        <CircleX size={13} aria-hidden="true" />
      ) : (
        <PullGlyph state={state} />
      )}
      {words && <span>{words}</span>}
      {more > 0 && <small>+{more}</small>}
    </button>
  )
}
