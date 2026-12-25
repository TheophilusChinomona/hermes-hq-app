import { useState, type ReactNode } from 'react'
import { goalKept, goalNotYet, rememberKept, rememberNotYet } from '../goalMemory'
import { smallerStepRequest } from '../shared/goalChat'
import { goalOffer, goalStall, leadDone, type GoalStall } from '../shared/goalCare'
import { uiText } from '../shared/localization'
import type { GoalAnswer } from '../shared/taskActions'
import type { Calendar } from '../shared/taskSchedule'
import type { ListedGoal, TaskList } from '../shared/tasks'
import { useHQ } from '../store'

const fill = (text: string, ...values: string[]) =>
  text.replace(/%(?:(\d)\$)?@/g, (_, at) => values[at ? Number(at) - 1 : 0] ?? '')

function Card({
  label,
  title,
  children,
  actions,
}: {
  label: string
  title?: string
  children: ReactNode
  actions: ReactNode
}) {
  return (
    <section className={'task-panel goal-card' + (title ? ' stalled' : '')} aria-label={label}>
      {title && <strong>{title}</strong>}
      <p>{children}</p>
      <div className="task-inline">{actions}</div>
    </section>
  )
}

/** What HQ asks about a goal: whether finished work is done, and whether one that stopped moving is still wanted. */
export function GoalCare({
  goal,
  list,
  dates,
  disabled,
  name,
  answer,
  ask,
  addTask,
}: {
  goal: ListedGoal
  list: TaskList
  dates: Calendar
  disabled: boolean
  name: (bot: string) => string
  /** Saves one quick answer on this goal. */
  answer: (fields: GoalAnswer, message: string) => Promise<boolean>
  /** Asks the lead in the goal's chat. Missing when there is no lead to ask here. */
  ask?: (text: string) => Promise<void>
  /** Opens this goal's own Add a Task, under a milestone or none. */
  addTask: (milestone: string) => void
}) {
  const language = useHQ((s) => s.prefs.language)
  const [, answered] = useState(0)
  const again = () => answered((n) => n + 1)
  const offer = goalOffer(goal, list.tasks, goalNotYet())
  const done = list.teams ? leadDone(goal) : undefined
  const stall = goalStall(goal, list.tasks, dates, Date.now(), goalKept()[goal.id])
  const reason = done && (done.text.trim() ? ': ' + done.text.trim().replace(/\.$/, '') + '.' : '.')
  const tick = (id: string) =>
    answer(
      {
        milestones: goal.milestones.map(({ id: key, title, due, done }) => ({
          id: key,
          title,
          due,
          done: key === id || done,
        })),
      },
      uiText('Milestone done'),
    )

  function question({ task, since }: GoalStall) {
    const from = dates.day(since)
    const when = new Intl.DateTimeFormat(language || undefined, {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      ...(from.slice(0, 4) !== dates.today.slice(0, 4) && { year: 'numeric' }),
    }).format(new Date(from))
    return fill(
      uiText('The next task, “%1$@”, has been open since %2$@. Still want this one?'),
      task.title,
      when,
    )
  }
  function smaller(stall: GoalStall) {
    if (ask) return void ask(smallerStepRequest(goal, stall))
    const { milestone } = stall.task
    addTask(goal.milestones.some((m) => m.id === milestone && !m.done) ? milestone! : '')
  }
  async function keep() {
    // Kept here too. An older add-on has nowhere to keep it.
    rememberKept(goal.id)
    again()
    if (list.teams) await answer({ keep: true }, uiText('Kept going'))
  }
  return (
    <>
      {offer && (
        <Card
          label={uiText('Looks finished')}
          actions={
            <>
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={() =>
                  void (offer.milestone
                    ? tick(offer.milestone.id)
                    : answer({ status: 'achieved' }, uiText('Achieved')))
                }
              >
                {offer.milestone ? uiText('Mark Done') : uiText('Mark Achieved')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={disabled}
                onClick={() => {
                  rememberNotYet(offer)
                  again()
                }}
              >
                {uiText('Not Yet')}
              </button>
            </>
          }
        >
          {offer.milestone
            ? fill(uiText('That was the last task in %@. Mark it done?'), offer.milestone.title)
            : uiText('Every milestone is done. Mark this goal achieved?')}
        </Card>
      )}
      {done && (
        <Card
          label={fill(uiText('%@ thinks this looks done'), name(done.by))}
          actions={
            <>
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={() =>
                  void answer(
                    { offer_answer: 'done' },
                    done.milestone ? uiText('Milestone done') : uiText('Achieved'),
                  )
                }
              >
                {done.milestone ? uiText('Mark Done') : uiText('Mark Achieved')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={disabled}
                onClick={() => void answer({ offer_answer: 'keep' }, uiText('Kept open'))}
              >
                {uiText('Not Yet')}
              </button>
            </>
          }
        >
          {done.milestone
            ? fill(
                uiText('%1$@ thinks %2$@ looks done%3$@ Mark it done?'),
                name(done.by),
                done.milestone.title,
                reason!,
              )
            : fill(uiText('%1$@ thinks this goal is achieved%2$@ Mark it achieved?'), name(done.by), reason!)}
        </Card>
      )}
      {stall && (
        <Card
          label={uiText('Stalled goal')}
          title={fill(uiText('Nothing has moved in %@ days'), String(stall.days))}
          actions={
            <>
              <button
                type="button"
                className="primary"
                disabled={disabled}
                title={uiText('Adds one small first step')}
                onClick={() => smaller(stall)}
              >
                {uiText('Smaller Step')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={disabled}
                title={uiText('Pauses the goal')}
                onClick={() => void answer({ status: 'paused' }, uiText('Paused'))}
              >
                {uiText('Pause')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={disabled}
                title={uiText('Keeps the goal under Let go')}
                onClick={() => void answer({ status: 'let_go' }, uiText('Let go'))}
              >
                {uiText('Let It Go')}
              </button>
              <button
                type="button"
                disabled={disabled}
                title={uiText('Asks again in two weeks')}
                onClick={() => void keep()}
              >
                {uiText('Keep Going')}
              </button>
            </>
          }
        >
          {question(stall)}
        </Card>
      )}
    </>
  )
}
