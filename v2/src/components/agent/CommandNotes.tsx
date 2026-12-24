import { uiText } from '../../shared/localization'
import { goalStep, loopStep } from '../../shared/commandPlan'
import type { Attachment } from '../../shared/types'
import { useResource } from '../ui'

export function runLabel(name: string, arg: string) {
  if (name === 'goal')
    return { set: uiText('Set goal'), pause: uiText('Pause goal'), clear: uiText('Clear goal') }[goalStep(arg) as 'set']
  if (name === 'loop') return loopStep(arg) === 'set' ? uiText('Start loop') : undefined
}

function ReplacesGoal({ profile, sid }: { profile: string; sid: string }) {
  const { value } = useResource(
    () => window.hq.rpc(profile, 'session.control.read', { session_id: sid }),
    [profile, sid],
  )
  const goal = value?.control.goal
  if (!goal || !['active', 'paused'].includes(goal.status)) return
  return <small>{uiText('This replaces the current goal: %@').replace('%@', () => goal.title)}</small>
}

/** What a goal, loop or reviewer does, before it runs. */
export function CommandNotes({ name, arg, profile, sid }: { name: string; arg: string; profile: string; sid?: string }) {
  if (name === 'goal' && goalStep(arg) === 'set')
    return (
      <>
        <small>{uiText('The Bot keeps working across turns until the goal is done or its turn limit is reached. Model charges may apply.')}</small>
        {sid && <ReplacesGoal profile={profile} sid={sid} />}
      </>
    )
  if (name === 'loop' && loopStep(arg) === 'set')
    return <small>{uiText('This repeats until you stop it. Model charges may apply.')}</small>
  if (name === 'review')
    return <small>{uiText('A second agent reviews this work. It can take a few minutes. Model charges may apply.')}</small>
  if (name === 'refine')
    return <small>{uiText('The Bot reviews this chat and saves lessons to its memory and skills. Model charges may apply.')}</small>
}

export function CommandFiles({ files, reason, kept }: { files: Attachment[]; reason?: string; kept?: boolean }) {
  if (reason) return <p role="alert">{reason}</p>
  if (kept) return <p role="status">{uiText('The files were not used. They are still in the draft.')}</p>
  if (!files.length) return
  return <small>{uiText('Files with this command: %@').replace('%@', () => files.map((f) => f.name).join(', '))}</small>
}
