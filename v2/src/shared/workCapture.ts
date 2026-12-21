import type { TaskChange, TaskDetail } from './agent'
import type { JobFields } from './jobs'

export function cardDraft(text: string, bots: { id: string; name: string }[]) {
  const draft: { title: string; priority?: number; assignee?: string } = { title: text.trim() }
  const levels: Record<string, number> = { low: 1, medium: 2, normal: 2, high: 3, urgent: 5 }
  for (let i = 0; i < 2; i++) {
    const priority = /[,\s]+(?:(low|medium|normal|high|urgent)[ -]+priority|priority\s+(\d{1,4}))[.!]?$/i.exec(draft.title)
    const person = /[,\s]+(?:assign(?:ed)?\s+to\s+@?|@)([^,\n]+?)[.!]?$/i.exec(draft.title)
    if (priority && draft.priority === undefined) {
      draft.priority = priority[1] ? levels[priority[1].toLowerCase()] : Number(priority[2])
      draft.title = draft.title.slice(0, priority.index)
    } else if (person && !draft.assignee) {
      const matches = bots.filter(b => [b.id, b.name].some(s => s.toLowerCase() === person[1].toLowerCase()))
      if (matches.length !== 1) break
      draft.assignee = matches[0].id
      draft.title = draft.title.slice(0, person.index)
    } else break
  }
  return draft.title ? draft : { title: text.trim() }
}

// A drop opens the same review as the keyboard actions. Never infer a dispatch or a result.
export function cardMove(task: TaskDetail, lane: string): TaskChange | undefined {
  const { status, revision } = task
  if (!task.writable || status === lane || ['running', 'archived'].includes(status)) return
  if (lane === 'blocked' && status === 'ready') return { action: 'block', revision, text: '' }
  if (lane === 'done' && ['blocked', 'ready', 'review'].includes(status)) return { action: 'complete', revision, text: '' }
  if (status === 'review' && lane !== 'ready') return
  if (lane === 'ready' && task.parents.some(p => !['done', 'archived'].includes(p.status))) return
  if (lane === 'ready' || lane === 'triage' || lane === 'todo' || lane === 'review')
    return { action: 'move', lane, revision }
}

export function jobDraft(text: string): JobFields {
  const input = text.trim()
  const cadence = /(?:^|[,\s]+)(daily|every day|weekdays|every weekday|weekends|every (?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)) at (\d\d?)(?::([0-5]\d))?\s*(am|pm)?(?=$|[,\s])/i.exec(input)
  let prompt = input, schedule = ''
  if (cadence) {
    const [, when, clock, minute, period] = cadence
    const hour = Number(clock)
    if (period ? hour > 0 && hour <= 12 : hour <= 23) {
      const h = period ? hour % 12 + (period.toLowerCase() === 'pm' ? 12 : 0) : hour
      const day = when.toLowerCase().replace(/^every /, '')
      const index = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].indexOf(day)
      const days = index >= 0 ? index : day.startsWith('weekday') ? '1-5' : day === 'weekends' ? '0,6' : '*'
      schedule = [Number(minute || 0), h, '*', '*', days].join(' ')
      prompt = input.replace(cadence[0], ' ').replace(/^\s*,\s*|,\s*$/g, '').trim()
    }
  }
  return { name: prompt.slice(0, 150), prompt, schedule, deliver: 'bot-chat', model: '', provider: '' }
}
