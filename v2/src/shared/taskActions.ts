import { record, string } from './identity'
import type { TaskFields } from './tasks'

export const taskColors = ['blue', 'green', 'orange', 'red', 'purple', 'pink', 'teal', 'yellow', 'gray']
export const customIntervals = ['every:2:days', 'every:2:weeks', 'every:3:months', 'after:1:weeks', 'after:2:weeks', 'after:1:months']
export const customRepeat = /^(every|after):([1-9]\d{0,2}):(day|week|month|year)s?$/
export function repeatLabel(rule: string) {
  const match = customRepeat.exec(rule)
  if (!match) return rule.charAt(0).toUpperCase() + rule.slice(1)
  const [, mode, count, unit] = match
  const duration = count + ' ' + unit + (count === '1' ? '' : 's')
  return mode === 'after' ? duration + ' after completion' : 'Every ' + duration
}

export const repeatRules = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly']
export type ChatLink = { profile: string; session_id: string }
export type TaskRef = { id: string; rev: number }
export type TaskSection = { id: string; name: string; color?: string; today?: boolean
  icon?: string; bot?: string; adds?: 'ask' | 'auto'; checked_at?: string }
export type IdeaSources = { chats: boolean; memory: boolean; files: boolean; web: boolean; chat_bots: string[]; connectors: string[] }
export type OfferOptions = { list?: boolean; plan?: boolean; in_goal?: boolean }
export function offerAlternatives(kind: string, hasPlan: boolean): [string, OfferOptions][] {
  if (kind === 'list') return [['Add without a list', { list: false }]]
  if (kind === 'plan' || (kind === 'goal' && hasPlan)) return [['Keep goal without plan', { plan: false }]]
  if (kind === 'tasks') return [['Just tasks', { in_goal: false }]]
  return []
}
export type TaskPreferences = {
  enabled: boolean
  goals: boolean
  capture: 'ask' | 'auto' | 'off'
  prep_per_day: number
  prep_every_hours: number
  quiet_start: string
  quiet_end: string
  ideas: boolean
  ideas_at: string
  ideas_max: number
  ideas_bot?: string
  ideas_bots?: string[]
  ideas_sources?: IdeaSources
  ideas_note?: string
  sort?: string
}
export type StepLog = { text: string; at: string; by: string }
/** Who reads a goal's number: you, or a Bot and the place it checks. */
export type MeasureSource = 'you' | { bot: string; what: string }
export type TaskMeasure = { start: number; target: number; now: number; unit: string; at?: string
  source?: MeasureSource; checked_at?: string }
export type Milestone = { id: string; title: string; due: string | null; done: boolean; done_at?: string }
export type GoalFields = {
  title: string
  why: string
  due: string | null
  status: 'active' | 'paused' | 'achieved' | 'let_go'
  milestones: Milestone[]
  measure: TaskMeasure | null
  lead: string | null
  helpers: string[]
  review: { day: number; time: string } | null
  adds: 'ask' | 'auto'
  known_to_all: boolean
  color?: string
}
/** A saved goal. A number left out stays as it is. `null` removes it. */
export type GoalChange = Omit<GoalFields, 'measure'> & { measure?: TaskMeasure | null }
/** One quick answer on a goal. Nothing else on it is written. */
export type GoalAnswer = { status: GoalFields['status'] } | { position: number } | { milestones: Milestone[] } | { keep: true } | { offer_answer: 'done' | 'keep' }
export type HQGoal = TaskRef & GoalFields & {
  chat?: ChatLink; log: StepLog[]; stands: string; created_at?: string; updated_at?: string; status_at?: string; kept_at?: string
  /** Its place among the goals, smallest first. */
  position?: number
  /** The lead's "this looks done", until you answer it. `what` is a milestone or "goal". */
  done?: { what: string; by: string; text: string }
}
export type Suggestion = { id: string; title: string; why: string; help: string; who: string; bot: string }
export type TaskOffer = {
  id: string
  session?: string
  title: string
  why: string
  bot: string
  kind: string
  state: string
  tasks: string[]
  milestones: string[]
  goal: string
  move: boolean
  existing?: {id: string; title: string}[]
  held?: boolean
  /** What accepting it made. */
  made?: { tasks: number; milestones: number }
}
export type TaskChange =
  | { kind: 'goal'; task?: TaskRef; fields: GoalChange }
  | { kind: 'goalAnswer'; task: TaskRef; fields: GoalAnswer }
  | { kind: 'deleteGoal'; id: string }
  | { kind: 'section'; rev: number; section: TaskSection; remove?: boolean }
  | { kind: 'sectionOrder'; rev: number; ids: string[] }
  | { kind: 'delete'; items: TaskRef[] }
  | { kind: 'batch'; items: (TaskRef & { fields: TaskFields })[] }
  | { kind: 'promote'; task: TaskRef; step: string }
  | { kind: 'prepare'; task: TaskRef; enabled: boolean }
  | { kind: 'preferences'; before: TaskPreferences; fields: Partial<TaskPreferences> }
  | { kind: 'idea'; id: string; action: 'dismiss' | 'add' | 'start' }
  | ({ kind: 'offer'; id: string; action: 'accept' | 'decline' | 'undo' | 'move' | 'leave' } & OfferOptions)
export type TaskPage = {
  html?: string
  summary: string
  next: string
  blocks: {
    title: string
    text: string
    table?: { columns: string[]; rows: string[][] }
    numbers: { label: string; value: string; note: string }[]
  }[]
}
export function records(value: unknown) {
  return Array.isArray(value) ? value.map(record) : []
}
function strings(value: unknown) {
  return Array.isArray(value) ? value.map(string).filter(Boolean) : []
}
export function chatLink(value: unknown): ChatLink | undefined {
  const chat = record(value)
  const profile = string(chat.profile),
    session_id = string(chat.session_id)
  return profile && session_id ? { profile, session_id } : undefined
}
export function taskLog(value: unknown): StepLog[] {
  return records(value).map((l) => ({ text: string(l.text), by: string(l.by), at: string(l.at) }))
}
export function taskGoal(value: unknown): HQGoal {
  const g = record(value),
    metric = record(g.measure),
    review = record(g.review),
    source = record(metric.source),
    done = record(g.offer)
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  return {
    id: string(g.id),
    created_at: string(g.created_at),
    updated_at: string(g.updated_at),
    ...(number(g.position) && { position: number(g.position) }),
    status_at: string(g.status_at),
    kept_at: string(g.kept_at),
    rev: number(g.rev),
    title: string(g.title),
    why: string(g.why),
    due: string(g.due) || null,
    status: g.status === 'paused' || g.status === 'achieved' || g.status === 'let_go' ? g.status : 'active',
    milestones: records(g.milestones).map((m) => ({
      id: string(m.id),
      title: string(m.title),
      due: string(m.due) || null,
      done: m.done === true,
      done_at: string(m.done_at),
    })),
    measure: g.measure
      ? {
          start: number(metric.start),
          target: number(metric.target),
          now: number(metric.now),
          unit: string(metric.unit),
          at: string(metric.at),
          source: string(source.bot) ? { bot: string(source.bot), what: string(source.what) } : 'you',
          checked_at: string(metric.checked_at),
        }
      : null,
    lead: string(g.lead) || null,
    helpers: strings(g.helpers),
    adds: g.adds === 'auto' ? 'auto' : 'ask',
    known_to_all: g.known_to_all !== false,
    review: g.review ? { day: number(review.day), time: string(review.time) } : null,
    // A color this app does not know shows as the default and stays as it is on the gateway.
    color: taskColors.includes(string(g.color)) ? string(g.color) : '',
    chat: chatLink(g.chat),
    ...(string(done.what) && done.kept !== true && {
      done: { what: string(done.what), by: string(done.by) || 'default', text: string(done.text) } }),
    stands: string(g.stands),
    log: taskLog(g.log),
  }
}
export function taskOffers(value: unknown): TaskOffer[] {
  return records(value)
    .filter((o) => o.state === 'new' || o.state === 'accepted')
    .map((o) => ({
      id: string(o.id),
      session: string(o.session_id) || undefined,
      title: string(o.title) || string(o.list),
      why: string(o.why),
      bot: string(o.bot),
      kind: string(o.kind) || 'list',
      state: string(o.state),
      tasks: records(o.tasks)
        .map((t) => string(t.title))
        .filter(Boolean),
      milestones: records(o.milestones)
        .map((m) => string(m.title))
        .filter(Boolean),
      goal: string(o.goal),
      move: o.move_state === 'new' && Array.isArray(o.move) && o.move.length > 0,
      ...(Array.isArray(o.move) && o.move.length ? {
        existing: records(o.move).map(t => ({id: string(t.id), title: string(t.title)})),
      } : {}),
      held: o.held === true,
      ...(o.state === 'accepted' && o.kind === 'plan' ? { made: {
        tasks: Array.isArray(o.added) ? o.added.length : 0,
        milestones: Array.isArray(o.made_milestones) ? o.made_milestones.length : 0,
      } } : {}),
    }))
}
export function taskPreferences(value: unknown): TaskPreferences {
  const v = record(value)
  return {
    enabled: v.enabled !== false,
    goals: v.goals !== false,
    capture: v.capture === 'auto' || v.capture === 'off' ? v.capture : 'ask',
    prep_per_day: Number(v.prep_per_day ?? 6),
    prep_every_hours: Number(v.prep_every_hours ?? 3),
    quiet_start: string(v.quiet_start) || '22:00',
    quiet_end: string(v.quiet_end) || '08:00',
    ideas: v.ideas === true,
    ideas_at: string(v.ideas_at) || '07:30',
    ideas_max: Number(v.ideas_max ?? 3),
    ...(typeof v.ideas_bot === 'string' && { ideas_bot: v.ideas_bot }),
    ...(Array.isArray(v.ideas_bots) && { ideas_bots: strings(v.ideas_bots) }),
    ...(typeof v.ideas_note === 'string' && { ideas_note: v.ideas_note }),
    ...(typeof v.sort === 'string' && { sort: v.sort }),
    ...(v.ideas_sources && typeof v.ideas_sources === 'object' ? { ideas_sources: ideaSources(v.ideas_sources) } : {}),
  }
}
export function ideaSources(value?: unknown): IdeaSources {
  const s = record(value)
  return { chats: s.chats !== false, memory: s.memory !== false, files: s.files === true, web: s.web === true,
    chat_bots: strings(s.chat_bots), connectors: strings(s.connectors) }
}
export function validPageId(id: string) {
  return typeof id === 'string' && /^(?:goal:)?[^:\x00-\x1f/\\]{1,128}$/.test(id) && !/^(?:goal:)?\.{1,2}$/.test(id)
}
export function normalizePage(value: unknown): TaskPage {
  const v = record(value)
  return {
    summary: string(v.summary),
    next: string(v.next),
    blocks: records(v.blocks).map((b) => {
      const table = record(b.table)
      return {
        title: string(b.title),
        text: string(b.text),
        table: Array.isArray(table.rows)
          ? {
              columns: Array.isArray(table.columns) ? table.columns.map(string) : [],
              rows: table.rows.map((row) => (Array.isArray(row) ? row.map(string) : [])),
            }
          : undefined,
        numbers: records(b.numbers).map((n) => ({
          label: string(n.label),
          value: string(n.value),
          note: string(n.note),
        })),
      }
    }),
  }
}
export function validDay(value: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
}
