import { useState } from 'react'
import { uiText } from '../shared/localization'
import { goalFinished, goalOutOfTurns, goalStale, sameGoal } from '../shared/goalState'
import type { ControlAction } from '../shared/agent'
import type { GoalSnapshot, SessionControlArgs } from '../../vendor/hermes/gateway-contract.generated'
import { openAgent } from '../store'
import { copy } from './ui'
import { useAction } from './agent/Workspace'

// Keep typed text when the shelf closes or the goal changes underneath it.
const drafts = new Map<string, { text: string; goal: GoalSnapshot }>()

export function GoalActions({
  goal, profile, sid, busy, refresh, controls = true,
}: {
  goal: GoalSnapshot
  profile: string
  sid: string
  busy: boolean
  refresh?: () => void
  /** The Activity page has its own reviewed controls. */
  controls?: boolean
}) {
  const id = JSON.stringify([profile, sid])
  const [editing, edit] = useState(() => drafts.get(id))
  const task = useAction()
  const change = (next?: { text: string; goal: GoalSnapshot }) => {
    if (next) drafts.set(id, next)
    else drafts.delete(id)
    edit(next)
  }
  const send = (action: ControlAction, expected: GoalSnapshot, args?: SessionControlArgs) =>
    task.run(async () => {
      const { control } = await window.hq.rpc(profile, 'session.control.read', { session_id: sid })
      if (!sameGoal(control.goal, expected)) {
        refresh?.()
        if (action === 'goal.edit' && control.goal && args?.text) change({ text: args.text, goal: control.goal })
        throw Error(uiText(control.goal
          ? 'The goal changed. Review it, then try again.'
          : 'This chat has no goal now. Copy your text to keep it.'))
      }
      await window.hq.call('sessionControl', { profile, sid, action, args, revision: control.revision })
      if (action === 'goal.edit') change()
      refresh?.()
    })
  const text = editing?.text.trim()
  const paused = goal.status === 'paused'
  const more = goalOutOfTurns(goal)
  const quiet = controls ? 'activity-quiet' : 'secondary'
  return (
    <>
      {task.feedback}
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (text) void send('goal.edit', editing.goal, { text })
          }}
        >
          {editing.goal.title !== goal.title && <p>{uiText('Current goal: %@').replace('%@', () => goal.title)}</p>}
          <textarea
            className="field"
            aria-label={uiText('Goal text')}
            autoFocus
            rows={3}
            maxLength={8000}
            value={editing.text}
            disabled={task.busy}
            onChange={(e) => change({ ...editing, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.stopPropagation()
                change()
              }
            }}
          />
          <div className="work-buttons">
            <button type="submit" className={controls ? 'activity-open' : 'primary'}
              disabled={task.busy || !text || text === editing.goal.title}>
              {uiText('Save goal')}
            </button>
            <button type="button" className={quiet} disabled={task.busy} onClick={() => { task.reset(); change() }}>
              {uiText('Cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="work-buttons">
          {controls && paused && (
            <button className="activity-open" disabled={task.busy || busy}
              title={uiText('This can send more requests to the Bot’s model.')}
              onClick={() => void send('goal.resume', goal)}>
              {more ? uiText('Continue') : uiText('Resume')}
            </button>
          )}
          {controls && more && (
            <button className="activity-quiet" onClick={() => openAgent('slash', '/goal continue ', profile)}>
              {uiText('Choose turns…')}
            </button>
          )}
          {controls && !paused && !goalFinished(goal) && (
            <button className="activity-quiet" disabled={task.busy} onClick={() => void send('goal.pause', goal)}>
              {uiText('Pause')}
            </button>
          )}
          {!goalFinished(goal) && (
            <button className={quiet} disabled={task.busy} onClick={() => change({ text: goal.title, goal })}>
              {uiText('Edit goal')}
            </button>
          )}
          <button className={quiet} onClick={() => void copy(goal.title)}>{uiText('Copy goal')}</button>
          {controls && goalStale(goal, busy) && (
            <button className="activity-quiet" disabled={task.busy} onClick={() => void send('goal.clear', goal)}>
              {uiText('Dismiss')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
