import { pagePrompt } from './pageAsk'
import { taskPosition } from './taskViews'
import type { TaskMeasure } from './taskActions'
import type { HQTask, ListedGoal, TaskList } from './tasks'

// What HQ asks a goal's lead, word for word as the iPhone writes it, so either app reads the other's chats.

type Goal = Pick<ListedGoal, 'id' | 'title' | 'why' | 'due' | 'measure' | 'milestones'>

export function goalSessionTitle(goal: Pick<ListedGoal, 'id' | 'title'>) {
  const name = Array.from(goal.title.trim())
  return (
    'Goal: ' +
    (name.length > 70 ? name.slice(0, 69).join('') + '…' : name.join('')) +
    ' · ' +
    goal.id.slice(0, 6)
  )
}

function measureNumber(value: number, unit: string) {
  const whole = value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return unit === '$' ? '$' + whole : whole
}
export function measureWords(measure: TaskMeasure) {
  const unit = measure.unit && measure.unit !== '$' ? ' ' + measure.unit : ''
  const now = measureNumber(measure.now, measure.unit),
    target = measureNumber(measure.target, measure.unit)
  return (measure.target < measure.start ? now + ', down to ' + target : now + ' of ' + target) + unit
}

export function goalDetails(goal: Goal, now = new Date()) {
  const lines = ['Goal: “' + goal.title + '”']
  if (goal.why.trim()) lines.push('Why: ' + goal.why.trim())
  const due = goal.due && Date.parse(goal.due.slice(0, 10))
  if (due) {
    const day = new Date(due)
    lines.push(
      'By ' +
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'UTC',
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          ...(day.getUTCFullYear() !== now.getFullYear() && { year: 'numeric' }),
        }).format(day),
    )
  }
  if (goal.measure) lines.push('Number: ' + measureWords(goal.measure))
  if (goal.milestones.length) lines.push('Milestones: ' + goal.milestones.map((m) => m.title).join('; '))
  lines.push('(Goal id ' + goal.id + ')')
  return lines.join('\n')
}

const flat = (text: string) => text.trim().split(/\s+/).join(' ')
const planStart = 'I just made this goal and want you to lead it.'
const wordsStart = 'In my words: “'
const wordsEnd = '”.'
const planSteps =
  'First look for what I already have for this: my notes and files, what you remember about me, ' +
  'earlier tries, a course or method I follow. Build on it. ' +
  'Then ask me at most three questions, all on one question card, each with choices to tap, and skip any that your ' +
  'looking or the goal above already answers. Ask them in this order: 1. what done looks like (a number or a date); 2. ' +
  'what I already have for it, or want to follow; 3. how much time a week I have for it. ' +
  'Then offer the plan with goals_offer (kind "plan"): the milestones, and only the first week\'s tasks, each with ' +
  "who. With it send name (a short name of a few words, when my goal's name is a sentence), why (one line, in my own " +
  'words), measure {unit, start, target} or due (YYYY-MM-DD) when I gave a number or a date, and built_on (up to ' +
  'three short lines on what the plan rests on: my answers and what you found). Nothing is added until I tap.'

export function planRequest(goal: Goal, now = new Date()) {
  const words = flat(goal.title)
  return (
    planStart +
    (words ? ' ' + wordsStart + words + wordsEnd : '') +
    '\n' +
    goalDetails(goal, now) +
    '\n' +
    planSteps
  )
}

// The goal's details go with the first words of its chat. A plan request already carries them.
export function goalMessage(words: string, goal: Goal, now = new Date()) {
  return words.trimStart().startsWith(planStart) ? words : words.trim() + '\n\n' + goalDetails(goal, now)
}

type Named = Pick<ListedGoal, 'id' | 'title'>
/** Ask for an Update. The Bot reads it and no bubble shows. */
export const updateRequest = (goal: Named) =>
  'Please look at where “' +
  goal.title +
  '” stands now, check its number if you read it, and update where it stands and ' +
  'its Goal Page (goals_update with stands and page). (Goal id ' +
  goal.id +
  ')'

/** A request with no bubble may hold only plain words. A title can hold invisible marks or a file mark, so those go. */
export const quietText = (text: string) =>
  'error' in pagePrompt(text)
    ? text
        .replace(/\p{Cf}/gu, '')
        .replace(/[\x00-\x1f\x7f]+/g, ' ')
        .replace(/(^|\s)@(file|image|folder|url):/gi, '$1$2:')
    : text

const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's')
/** Tells the lead its plan was taken, with what accepting it made. No bubble shows. */
export function planTakenRequest(goal: Named, made: { tasks: number; milestones: number }) {
  const parts = [
    made.milestones > 0 && count(made.milestones, 'milestone'),
    made.tasks > 0 && count(made.tasks, 'task'),
  ].filter(Boolean)
  const words = parts.length
    ? parts.join(' and ') + (made.milestones + made.tasks === 1 ? ' is' : ' are') + ' on it now'
    : 'nothing new is on it, only its set-up'
  return (
    'I took your plan for “' +
    goal.title +
    '”: ' +
    words +
    '. Start your own tasks under it now, then tell me where it stands ' +
    'in one line (goals_update with stands). (Goal id ' +
    goal.id +
    ')'
  )
}

const smallerStart = 'Nothing has moved on “'
const smallerEnd =
  'Offer me one smaller first step I can do today (goals_offer, kind "tasks"), and ask nothing else.'
export const smallerStepWords = 'A smaller first step, please'
/** Smaller Step. Your bubble says `smallerStepWords`. */
export const smallerStepRequest = (goal: Named, stall: { days: number; task?: { title: string } }) =>
  smallerStart +
  goal.title +
  '” in ' +
  stall.days +
  ' days. ' +
  (stall.task ? 'The next task, “' + stall.task.title + '”, ' : 'Nothing under it ') +
  "hasn't been done. " +
  smallerEnd +
  ' (Goal id ' +
  goal.id +
  ')'

/** What you wrote, without what HQ added for the Bot. Any other text comes back as it is. */
export function goalShown(text: string) {
  if (!text.includes('(Goal id ')) return text
  const line = flat(text)
  if (line.startsWith(smallerStart) && line.includes(smallerEnd + ' (Goal id ')) return smallerStepWords
  if (line.startsWith(planStart + ' ' + wordsStart)) {
    const rest = line.slice(planStart.length + 1 + wordsStart.length)
    const end = rest.indexOf(wordsEnd + ' Goal: “')
    return end > 0 ? rest.slice(0, end) : text
  }
  if (!/\n\(Goal id [^\n)]+\)$/.test(text)) return text
  const details = text.lastIndexOf('\n\nGoal: “')
  return details > 0 ? text.slice(0, details).trimEnd() : text
}

export const goalTasks = (tasks: HQTask[], goal: string) =>
  tasks
    .filter((t) => t.goal === goal)
    .sort((a, b) => taskPosition(a) - taskPosition(b) || a.id.localeCompare(b.id))

/** The goal's tasks under each milestone, then those under none, or under one the goal no longer has. */
export function goalGroups(goal: Pick<ListedGoal, 'id' | 'milestones'>, tasks: HQTask[]) {
  const all = goalTasks(tasks, goal.id)
  const known = new Set(goal.milestones.map((m) => m.id))
  return {
    milestones: goal.milestones.map((milestone) => ({
      milestone,
      tasks: all.filter((t) => t.milestone === milestone.id),
    })),
    loose: all.filter((t) => !t.milestone || !known.has(t.milestone)),
  }
}
export const doneOf = (tasks: HQTask[]) =>
  tasks.length ? tasks.filter((t) => t.status === 'done').length + ' of ' + tasks.length : ''

/** An active goal with no milestone, no open task and no plan waiting for an answer. */
export function needsPlan(
  goal: Pick<ListedGoal, 'id' | 'milestones' | 'status'>,
  tasks: HQTask[],
  offers: TaskList['offers'] = [],
) {
  return (
    goal.status === 'active' &&
    !goal.milestones.length &&
    !tasks.some((t) => t.goal === goal.id && t.status !== 'done') &&
    !offers.some((o) => o.kind === 'plan' && o.state === 'new' && !o.held && o.goal === goal.id)
  )
}

const asked = new Map<string, number>()
/** The same plan is never asked for twice within a minute. True notes it as asked. */
export function mayAskPlan(goal: string, now = Date.now()) {
  const at = asked.get(goal)
  if (at !== undefined && now >= at && now - at < 60_000) return false
  asked.set(goal, now)
  return true
}
/** The request was not sent, so it can be asked again at once. */
export const planNotAsked = (goal: string) => void asked.delete(goal)
