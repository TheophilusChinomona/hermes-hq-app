import { useEffect, useState } from 'react'
import { OctagonAlert, TriangleAlert } from 'lucide-react'
import type { TaskDetail } from '../../shared/agent'
import { blockReason, runningFor, wontRun } from '../../shared/kanbanCare'
import { uiText } from '../../shared/localization'
import type { Bot } from '../../shared/types'
import { Face } from '../Face'
import { copy } from '../ui'

export function useMinute(on: boolean) {
  const [now, tick] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    tick(Date.now())
    const timer = window.setInterval(() => tick(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [on])
  return now
}

type Step = { label: string; act: () => void; main?: boolean }

function Callout({
  severity,
  title,
  detail,
  steps,
}: {
  severity: string
  title: string
  detail: string
  steps: Step[]
}) {
  const [open, unfold] = useState(false)
  const long = detail.length > 180
  const Icon = severity === 'error' ? OctagonAlert : TriangleAlert
  return (
    <section className="kanban-callout" data-severity={severity} aria-label={title}>
      <h4>
        <Icon size={16} /> {title}
      </h4>
      {detail && (
        <p>
          {long && !open ? detail.slice(0, 180) + '…' : detail}{' '}
          {long && (
            <button type="button" aria-expanded={open} onClick={() => unfold(!open)}>
              {open ? uiText('Show Less') : uiText('Show More')}
            </button>
          )}
        </p>
      )}
      {steps.length > 0 && (
        <div className="agent-actions left">
          {steps.map((step) => (
            <button
              type="button"
              key={step.label}
              className={step.main ? 'primary' : 'secondary'}
              onClick={step.act}
            >
              {step.label}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

// What a card needs from you, before anything else on its page: Hermes' own warnings, why it is blocked, that it
// will never start, how long it has run, and its last error.
export function CardCare({
  task,
  bot,
  unblock,
  reclaim,
  assign,
}: {
  task: TaskDetail
  bot?: Bot
  unblock?: () => void
  reclaim?: () => void
  assign?: () => void
}) {
  const running = task.status === 'running'
  const now = useMinute(running)
  const problems = task.problems ?? []
  const next: Step[] =
    task.status === 'blocked' && unblock ? [{ label: uiText('Unblock'), act: unblock, main: true }] : []
  const time = running && runningFor(task.startedAt, now)
  return (
    <>
      {running && (
        <div className="kanban-working" role="status">
          {bot && <Face bot={bot} size={28} still />}
          <span>
            <strong>
              {task.assignee
                ? uiText('%@ is working on it').replace('%@', () => bot?.name || '@' + task.assignee)
                : uiText('A bot is working on it')}
            </strong>
            <small>{!time ? uiText('Started just now') : uiText('%@ so far').replace('%@', time)}</small>
          </span>
        </div>
      )}
      {!problems.length && task.status === 'blocked' && (
        <Callout
          severity="warning"
          title={blockReason(task.blockKind)}
          steps={next}
          detail={uiText(
            'The bot stopped and is waiting. Add a comment with what it needs, then unblock it.',
          )}
        />
      )}
      {problems.map((problem, index) => (
        <Callout
          key={index}
          severity={problem.severity}
          detail={problem.detail}
          title={problem.title + (problem.count > 1 ? ' ×' + problem.count : '')}
          steps={[
            // The first callout holds the page's one next step.
            ...(index === 0 ? next : []),
            ...problem.actions.flatMap((action): Step[] => {
              if (action.kind === 'unblock')
                return unblock && !(index === 0 && next.length) ? [{ label: action.label, act: unblock }] : []
              if (action.kind === 'reclaim') return reclaim ? [{ label: action.label, act: reclaim }] : []
              return [
                {
                  label: action.command
                    ? action.label + ' · ' + uiText('Copies %@').replace('%@', () => action.command!)
                    : action.label,
                  act: () => void copy(action.command || action.label),
                },
              ]
            }),
          ]}
        />
      ))}
      {wontRun(task) && (
        <Callout
          severity="warning"
          title={uiText('Won’t Run Yet')}
          detail={uiText('No one is assigned and this board has no default bot. Assign it to a bot.')}
          steps={assign ? [{ label: uiText('Assign'), act: assign, main: true }] : []}
        />
      )}
      {task.lastError && (
        <section className="kanban-callout" data-severity="error" aria-label={uiText('Last Error')}>
          <h4>{uiText('Last Error')}</h4>
          <pre>{task.lastError}</pre>
        </section>
      )}
    </>
  )
}
