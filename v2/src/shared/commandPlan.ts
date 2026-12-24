import type { CommandMatch } from './hermesCommands'

export type GoalStep = 'status' | 'subgoals' | 'resume' | 'pause' | 'clear' | 'edit' | 'gate' | 'set'

// Hermes reads these words before it reads goal text, so "/goal resume the work"
// resumes and "/goal clear the desk" sets a goal.
export function goalStep(arg: string): GoalStep {
  const value = arg.trim()
  const [first = ''] = value.toLowerCase().split(/\s+/)
  if (!first || first === 'status' || first === 'show') return 'status'
  if (first === 'subgoals') return 'subgoals'
  if (first === 'resume' || first === 'continue' || first === 'unpause') return 'resume'
  if (first === 'pause') return 'pause'
  if (/^(?:clear|stop|done)$/i.test(value)) return 'clear'
  if (first === 'add' || first === 'remove' || first === 'wait' || first === 'unwait') return 'edit'
  return first === 'gate' ? 'gate' : 'set'
}
export function loopStep(arg: string) {
  const value = arg.trim().toLowerCase()
  if (!value || value === 'status' || value === 'help') return 'status' as const
  return /^(?:pause|resume|stop|clear|cancel|off)$/.test(value) ? 'control' as const : 'set' as const
}

/** Commands the shared gateway runs in place. Each needs `slash_exec` in this session's catalog. */
export const reviewAgents = new Set(['review', 'refine'])
export const freeText = (name: string, arg: string) =>
  reviewAgents.has(name) || (name === 'goal' && goalStep(arg) === 'set') || (name === 'loop' && loopStep(arg) === 'set')

export function needsReview(name: string, arg: string) {
  return name === 'goal' || name === 'stop' || name === 'reload' || reviewAgents.has(name) ||
    (name === 'loop' && loopStep(arg) !== 'status') ||
    (name === 'reasoning' && !!arg) || (name === 'fast' && arg !== 'status')
}
/** Hermes answers these beside a running reply. */
export function runsWhileBusy(match: Pick<CommandMatch, 'name' | 'busy'>, arg: string) {
  return !!match.busy ||
    (match.name === 'goal' && ['status', 'subgoals', 'pause', 'clear'].includes(goalStep(arg))) ||
    (match.name === 'loop' && loopStep(arg) !== 'set')
}

/** How a command carries files, or why it cannot. */
export function fileRoute(match: Pick<CommandMatch, 'name' | 'kind'>, arg: string): 'message' | 'side' | 'agent' | undefined {
  if (match.kind === 'skill' || match.kind === 'prompt' || (match.name === 'goal' && goalStep(arg) === 'set')) return 'message'
  if (match.name === 'btw' || match.name === 'bg') return 'side'
  if (reviewAgents.has(match.name)) return 'agent'
}
export const noFiles = (name: string) => '/' + name + ' does not take attachments. Your files are still in the draft.'
