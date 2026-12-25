import { useState, type HTMLAttributes, type MouseEventHandler } from 'react'
import { ChevronRight, Circle, ClipboardList } from 'lucide-react'
import { uiText } from '../shared/localization'
import type { HQTask, ListedGoal, TaskList } from '../shared/tasks'
import type { Calendar } from '../shared/taskSchedule'
import type { Bot } from '../shared/types'
import { useHQ } from '../store'
import { Face } from './Face'
import { fillWords, goalCard, shelfGoals, teamWords, type GoalCard } from './goalCards'
import { GoalRing } from './GoalRing'
import { Button, keyboardContext } from './ui'

function useGoalWords(bots: Bot[]) {
  const language = useHQ((s) => s.prefs.language)
  const name = (id: string) => bots.find((b) => b.id === id)?.name || id
  return { language, spoken: (card: GoalCard) => teamWords(card, name, language) }
}

/** The Bots on a goal, the lead first. The lead's dot says something waits for you. */
function Team({ card, bots }: { card: GoalCard; bots: Bot[] }) {
  const faces = card.team.slice(0, 3).flatMap((id) => bots.find((b) => b.id === id) || [])
  return (
    faces.length > 0 && (
      <span className={'goal-team' + (card.waits ? ' waits' : '')} aria-hidden="true">
        {faces.map((bot) => (
          <Face key={bot.id} size={20} still bot={bot} />
        ))}
      </span>
    )
  )
}

/** One goal in the Goals view: how far along, how it is doing, and its next task with a circle to tick. */
export function GoalRow({
  goal,
  list,
  dates,
  bots,
  busy,
  readOnly,
  open,
  tick,
  context,
  order,
}: {
  goal: ListedGoal
  list: TaskList
  dates: Calendar
  bots: Bot[]
  busy: boolean
  readOnly: boolean
  open: () => void
  tick: (task: HQTask) => void
  context: MouseEventHandler<HTMLElement>
  order: HTMLAttributes<HTMLDivElement>
}) {
  const { language, spoken } = useGoalWords(bots)
  const card = goalCard(goal, list, dates, language)
  const { next } = card
  return (
    <div {...order} className={'goal-row' + (card.quiet ? ' quiet' : '')} onContextMenu={context}>
      <button
        type="button"
        className="row"
        data-goal={goal.id}
        aria-description={spoken(card) || undefined}
        onKeyDown={keyboardContext}
        onClick={open}
      >
        <GoalRing
          size={26}
          color={goal.color}
          fraction={card.fraction}
          quiet={goal.status === 'paused' || goal.status === 'let_go'}
        />
        <span className="row-body">
          <span>{card.title}</span>
          <small>
            {card.line}
            {card.pace && (
              <>
                {' · '}
                <span className={'goal-pace ' + card.pace.tone}>{card.pace.words}</span>
              </>
            )}
          </small>
          {card.stall && <small className="goal-stall">{card.stall}</small>}
        </span>
        <Team card={card} bots={bots} />
      </button>
      {next.task && (
        <div className="goal-next">
          <Button
            icon={Circle}
            plain
            size={18}
            disabled={busy || readOnly}
            label={fillWords('Mark %@ Done', next.task.title)}
            onClick={() => tick(next.task!)}
          />
          <span className="ellipsis" title={next.words}>
            {next.task.title || uiText('Untitled Task')}
          </span>
        </div>
      )}
      {next.plan && (
        <div className="goal-next">
          <ClipboardList size={18} aria-hidden="true" />
          <span>{next.words}</span>
        </div>
      )}
    </div>
  )
}

const fold = 'hq.goals.shelfFolded'
function wasFolded() {
  try {
    return localStorage.getItem(fold) === 'true'
  } catch {
    return false
  }
}

/** Today leads with your active goals, one quiet line each, three at most. */
export function GoalShelf({
  list,
  dates,
  bots,
  bot,
  today,
  searching,
  disabled,
  open,
  all,
}: {
  list: TaskList
  dates: Calendar
  bots: Bot[]
  /** The Bot filter. */
  bot: string
  today: boolean
  searching: boolean
  disabled: boolean
  open: (id: string) => void
  all: () => void
}) {
  const { language, spoken } = useGoalWords(bots)
  const [folded, setFolded] = useState(wasFolded)
  const goals = shelfGoals(list, { today, searching, bot })
  if (!goals.length) return null
  function toggle() {
    const next = !folded
    setFolded(next)
    try {
      localStorage.setItem(fold, String(next))
    } catch {
      /* Kept until Tasks closes. */
    }
  }
  return (
    <section className="section task-group goal-shelf" aria-label={uiText('Goals')}>
      <div className="section-title">
        <button
          type="button"
          aria-expanded={!folded}
          aria-label={folded ? uiText('Show Goals') : uiText('Hide Goals')}
          onClick={toggle}
        >
          <span>{uiText('Goals')}</span>
          {folded && <small>{goals.length}</small>}
        </button>
        <button type="button" disabled={disabled} aria-label={uiText('All Goals')} onClick={all}>
          {fillWords('All %@', goals.length)} <ChevronRight size={14} />
        </button>
      </div>
      {!folded && (
        <div className="box">
          {goals.slice(0, 3).map((goal) => {
            const card = goalCard(goal, list, dates, language)
            return (
              <button
                key={goal.id}
                type="button"
                className="row"
                title={card.next.words}
                disabled={disabled}
                aria-description={[card.pace?.words, card.next.words, spoken(card)]
                  .filter(Boolean)
                  .join('. ')}
                onClick={() => open(goal.id)}
              >
                <GoalRing size={20} color={goal.color} fraction={card.fraction} />
                <span className="row-body">
                  <span className="ellipsis">{card.title}</span>
                </span>
                <small className={card.stall ? 'goal-stall' : undefined}>{card.stall || card.short}</small>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
