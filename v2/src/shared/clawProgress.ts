import { uiText } from './localization'
import type { ActivityEntry } from './activityPill'

type Progress = { done: number; steps: { state: string }[] }

// OpenClaw keeps session progress apart from the transcript, so a card can
// outlive its work. Only an explicit step in progress belongs above the message
// box, as on iPhone. Saved notes and past work stay in the inspector.
export const liveChecklist = (progress: Progress | undefined) =>
  !!progress?.steps.some((step) => step.state === 'in_progress')

/** The list was being worked on here and every step is now done. */
export const finishedChecklist = (wasLive: boolean, progress: Progress | undefined) =>
  wasLive && !!progress?.steps.length && progress.steps.every((step) => step.state === 'completed')

export function clawTaskEntry(progress: Progress | undefined, finished: boolean): ActivityEntry | undefined {
  if (!progress?.steps.length || (!finished && !liveChecklist(progress))) return
  const count = progress.done + '/' + progress.steps.length
  return {
    kind: 'tasks',
    title: finished ? 'Task complete' : 'Tasks',
    words: finished ? uiText('Task complete') : 'Tasks ' + count,
    value: count,
    running: !finished,
  }
}
