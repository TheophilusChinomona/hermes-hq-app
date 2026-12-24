import { uiText } from '../../shared/localization'
import { useState } from 'react'
import { Check, Clock3, Target, Trash2, Repeat2, Activity } from 'lucide-react'
import type {
  SessionControlSnapshot,
  SessionControlArgs,
} from '../../../vendor/hermes/gateway-contract.generated'
import { pretty, type AgentNavigate, type ControlAction } from '../../shared/agent'
import { isRemote } from '../../shared/availability'
import { useHQ } from '../../store'
import { Button, Row, Section, Spinner } from '../ui'
import { useAction } from './Workspace'
import { GoalActions } from '../GoalActions'
import { goalOutOfTurns } from '../../shared/goalState'

type GoalEdit = {
  action: ControlAction
  label: string
  args?: SessionControlArgs
  revision: string
  summary?: string
}
type Props = {
  profile: string
  sid: string
  go: AgentNavigate
  current: SessionControlSnapshot
  refresh: () => void
}
const time = (value?: number) =>
  value ? new Date(value < 1e11 ? value * 1000 : value).toLocaleString() : undefined

export function Ongoing({ profile, sid, current: c, go, refresh }: Props) {
  const remote = useHQ((s) => isRemote(s.host))
  const [change, review] = useState<GoalEdit>()
  const [subgoal, type] = useState('')
  const [answer, show] = useState('')
  const task = useAction()
  const goal = c.goal,
    loop = c.loop,
    beat = c.heartbeat
  const controls = (kind: 'goal' | 'loop' | 'heartbeat', status: string) => {
    const paused = status === 'paused'
    const more = kind === 'goal' && !!goal && goalOutOfTurns(goal)
    const title = kind === 'loop' ? 'Stop loop' : kind === 'goal' ? 'Clear goal' : 'Clear heartbeat'
    return (
      <div className="agent-actions left">
        {!['complete', 'completed', 'failed', 'ended', 'stopped', 'cancelled', 'cleared'].includes(
          status,
        ) && (
          <button
            className="secondary"
            onClick={() =>
              ask(
                (kind + (paused ? '.resume' : '.pause')) as ControlAction,
                (more ? 'Continue ' : paused ? 'Resume ' : 'Pause ') + kind,
              )
            }
          >
            {more ? uiText("Continue") + " " : paused ? uiText("Resume") + " " : uiText("Pause") + " "}
            {kind}
          </button>
        )}
        {kind === 'goal' && goal?.wait_barrier && (
          <button className="secondary" onClick={() => ask('goal.unwait', 'End wait')}>
            End wait
          </button>
        )}
        <button
          className="secondary"
          onClick={() =>
            ask(kind === 'loop' ? 'loop.stop' : kind === 'goal' ? 'goal.clear' : 'heartbeat.clear', title)
          }
        >
          {title}
        </button>
      </div>
    )
  }
  function ask(action: ControlAction, label: string, args?: SessionControlArgs, summary?: string) {
    task.reset()
    show('')
    review({ action, label, args, summary, revision: c.revision })
    requestAnimationFrame(() => document.querySelector('.work-review')?.scrollIntoView({ block: 'nearest' }))
  }
  function apply() {
    if (!change) return
    void task.run(async () => {
      const result = await window.hq.call('sessionControl', {
        profile,
        sid,
        action: change.action,
        args: change.args,
        revision: change.revision,
      })
      show(result.output || 'Hermes updated this conversation.')
      if (change.action === 'subgoal.add') type('')
      review(undefined)
      refresh()
    })
  }
  return (
    <>
      {task.feedback}
      {answer && (
        <pre className="agent-pre" role="status">
          {answer}
        </pre>
      )}
      {change && (
        <div className="agent-form work-review">
          <h3>
            {change.label} for @{profile}?
          </h3>
          {change.summary && <p>{change.summary}</p>}
          {c.revision !== change.revision ? (
            <p className="danger">{uiText("Activity changed. Cancel and review the current state first.")}</p>
          ) : (
            <p>
              {change.action.endsWith('.resume') || change.action === 'goal.unwait'
                ? 'This may restart work or send additional requests to your model.'
                : 'This changes the open conversation in all Hermes clients.'}
            </p>
          )}
          <div className="agent-actions">
            <button
              className="secondary"
              disabled={task.busy}
              onClick={() => {
                review(undefined)
                task.reset()
              }}
            >
              {uiText("Cancel")}
            </button>
            <button
              className="primary"
              disabled={task.busy || change.revision !== c.revision}
              onClick={apply}
            >
              {task.busy ? <Spinner /> : 'Confirm change'}
            </button>
          </div>
        </div>
      )}
      <fieldset disabled={!!change || task.busy} className="agent-fields">
        <Section title={uiText("Goals and ongoing work")}>
          {goal && (
            <>
              <Row
                icon={Target}
                detail={goal.title}
                right={
                  <small>
                    {pretty(goal.status)} · {goal.turns_used}/{goal.max_turns} turns
                  </small>
                }
              >
                {uiText("Goal")}
              </Row>
              <div className="work-info">
                {Object.entries(goal.contract || {}).map(
                  ([label, value]) =>
                    value && (
                      <p key={label}>
                        <strong>{pretty(label)}</strong> {String(value)}
                      </p>
                    ),
                )}
                {goal.last_reason && <p>{goal.last_reason}</p>}
                {goal.paused_reason && <p>{goal.paused_reason}</p>}
                {goal.wait_barrier && (
                  <p>
                    {uiText("Waiting")}{' '}
                    {goal.wait_barrier.type === 'until'
                      ? 'until ' + time(goal.wait_barrier.until_at)
                      : 'for ' + goal.wait_barrier.type + ' ' + goal.wait_barrier.target}{' '}
                    · {goal.wait_barrier.reason}
                  </p>
                )}
                {controls('goal', goal.status)}
                <GoalActions key={sid} goal={goal} profile={profile} sid={sid} busy={false} refresh={refresh} controls={false} />
              </div>
              {(goal.subgoals || []).map((text, i) => (
                <Row
                  key={i}
                  detail={text}
                  right={
                    <Button
                      icon={Trash2}
                      size={14}
                      plain
                      label={'Remove subgoal ' + (i + 1)}
                      onClick={() => ask('subgoal.remove', 'Remove subgoal', { index: i + 1 }, text)}
                    />
                  }
                >
                  Subgoal {i + 1}
                </Row>
              ))}
              <div className="work-info">
                <div className="agent-actions left">
                  <input
                    className="field"
                    aria-label={uiText("New subgoal")}
                    value={subgoal}
                    maxLength={4000}
                    placeholder={uiText("Add a subgoal")}
                    onChange={(e) => type(e.target.value)}
                  />
                  <button
                    className="secondary"
                    disabled={!subgoal.trim()}
                    onClick={() =>
                      ask('subgoal.add', 'Add subgoal', { text: subgoal.trim() }, subgoal.trim())
                    }
                  >
                    <Check size={14} />
                    Add subgoal
                  </button>
                  {!!goal.subgoals?.length && (
                    <button className="secondary" onClick={() => ask('subgoal.clear', 'Clear all subgoals')}>
                      Clear subgoals
                    </button>
                  )}
                </div>
              </div>
              {goal.gates?.map((g, i) => (
                <Row key={i} detail={g.command} right={<small>{g.attempts} attempts</small>}>
                  Verification {i + 1}
                </Row>
              ))}
            </>
          )}
          {loop && (
            <>
              <Row
                icon={Repeat2}
                detail={loop.prompt}
                right={
                  <small>
                    {pretty(loop.status)} · {loop.ticks_fired} runs
                  </small>
                }
              >
                Loop
              </Row>
              <div className="work-info">
                <p>
                  Every {loop.interval_seconds} seconds
                  {time(loop.next_due_at) && ' · Next run ' + time(loop.next_due_at)}
                </p>
                {loop.paused_reason && <p>{loop.paused_reason}</p>}
                {controls('loop', loop.status)}
              </div>
            </>
          )}
          {beat && (
            <>
              <Row
                icon={Activity}
                detail={beat.prompt}
                right={
                  <small>
                    {pretty(beat.status)} · {beat.fire_count} runs
                  </small>
                }
              >
                Heartbeat
              </Row>
              <div className="work-info">
                <p>Every {beat.interval_seconds} seconds</p>
                {controls('heartbeat', beat.status)}
              </div>
            </>
          )}
          {!goal && !loop && !beat && <Row>{uiText("No active goals, loops, or heartbeats.")}</Row>}
          {!remote && (
            <Row
              action={() => go('setup', 'resume')}
              icon={Clock3}
              detail="Use /goal or /loop in this conversation."
            >
              Manage in the interactive client
            </Row>
          )}
        </Section>
      </fieldset>
    </>
  )
}
