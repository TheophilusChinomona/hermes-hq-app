import { serializeTaskFields } from '../src/shared/tasks'
import {
  taskColors, ideaSources, type OfferOptions,
  validDay,
  type TaskChange,
  type TaskRef,
  type TaskPreferences,
  type GoalChange,
  type GoalAnswer,
  type MeasureSource,
  type Milestone,
} from '../src/shared/taskActions'

const goalStates = ['active', 'paused', 'achieved', 'let_go']
const requireValid = (ok: unknown, message = 'Refresh Tasks and check the changes.') => {
  if (!ok) throw new Error(message)
}
function id(raw: string) {
  requireValid(typeof raw === 'string' && raw.length > 0 && raw.length <= 128 && !/[\x00-\x1F/\\]/.test(raw))
  return raw
}
function text(value: string, limit: number) {
  requireValid(typeof value === 'string' && value.length <= limit)
  return value.trim()
}
function reference(raw: TaskRef) {
  requireValid(Number.isSafeInteger(raw?.rev) && raw.rev >= 0)
  return { id: id(raw.id), rev: raw.rev }
}
function validTime(value: string) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}
function date(value: string | null) {
  requireValid(value === null || validDay(value), 'Choose a valid date.')
  return value
}
function preferences(input: Partial<TaskPreferences>) {
  const fields: Partial<TaskPreferences> = {}
  for (const key of ['enabled', 'ideas', 'goals'] as const) {
    if (key in input) {
      requireValid(typeof input[key] === 'boolean')
      fields[key] = input[key]
    }
  }
  if ('capture' in input) {
    requireValid(['ask', 'off', 'auto'].includes(input.capture!))
    fields.capture = input.capture
  }
  for (const key of ['quiet_start', 'quiet_end', 'ideas_at'] as const) {
    if (key in input) {
      requireValid(validTime(input[key]!), 'Choose a valid time.')
      fields[key] = input[key]
    }
  }
  for (const key of ['prep_per_day', 'prep_every_hours', 'ideas_max'] as const) {
    if (key in input) {
      const n = input[key]!
      requireValid(
        Number.isInteger(n) &&
          n >= (key === 'prep_per_day' ? 0 : 1) &&
          n <= { prep_per_day: 100, prep_every_hours: 24, ideas_max: 5 }[key],
      )
      fields[key] = n
    }
  }
  if ('ideas_note' in input) fields.ideas_note = text(input.ideas_note!, 800)
  // A newer add-on may keep an order this app doesn't know. Only a new choice is limited.
  if ('sort' in input) fields.sort = text(input.sort!, 40)
  if ('ideas_bot' in input) fields.ideas_bot = id(input.ideas_bot!)
  const ids = (values: string[]) => {
    requireValid(Array.isArray(values) && values.length <= 256 && new Set(values).size === values.length)
    return values.map(id)
  }
  if ('ideas_bots' in input) fields.ideas_bots = ids(input.ideas_bots!)
  if ('ideas_sources' in input) {
    const source = input.ideas_sources!
    requireValid(source && [source.chats, source.memory, source.files, source.web].every(v => typeof v === 'boolean'))
    ids(source.chat_bots)
    requireValid(ids(source.connectors).every(k => /^(mcp|composio):.+/.test(k)), 'Enter a connected app ID.')
    fields.ideas_sources = ideaSources(source)
  }
  requireValid(Object.keys(fields).length)
  return fields
}
function goalMilestones(rows: Milestone[]) {
  requireValid(Array.isArray(rows) && rows.length <= 30 && new Set(rows.map((m) => m.id)).size === rows.length)
  return rows.map((m) => {
    requireValid(text(m.title, 120) && typeof m.done === 'boolean', 'Name each milestone.')
    return { id: id(m.id), title: text(m.title, 120), due: date(m.due), done: m.done }
  })
}
// Sent only when it changes. The gateway forgets when a Bot last looked each time it is written.
function measureSource(source: MeasureSource, known: (bot: string) => boolean): MeasureSource {
  if (source === 'you') return source
  requireValid(source && known(id(source.bot)), 'Choose an available Bot to read this number.')
  return { bot: source.bot, what: text(source.what, 80) }
}
function goalAnswer(raw: GoalAnswer): GoalAnswer {
  requireValid(raw && Object.keys(raw).length === 1)
  if ('status' in raw) {
    requireValid(goalStates.includes(raw.status))
    return { status: raw.status }
  }
  if ('position' in raw) {
    requireValid(Number.isFinite(raw.position), 'Choose a valid goal position.')
    return { position: raw.position }
  }
  if ('milestones' in raw) return { milestones: goalMilestones(raw.milestones) }
  if ('keep' in raw) {
    requireValid(raw.keep === true)
    return { keep: true }
  }
  requireValid(raw.offer_answer === 'done' || raw.offer_answer === 'keep')
  return { offer_answer: raw.offer_answer }
}
// IPC values have to be validated again outside the renderer. Project only the
// exact writable fields. Historical activity and linked chats come from HQ.
export function taskChange(raw: TaskChange, known: (bot: string) => boolean): TaskChange {
  const { kind } = raw
  switch (kind) {
    case 'preferences': {
      const fields = preferences(raw.fields)
      const before = preferences(raw.before)
      requireValid(Object.keys(fields).every((k) => Object.hasOwn(before, k) ||
        ['ideas_sources', 'ideas_bot', 'ideas_bots', 'ideas_note', 'sort'].includes(k)))
      if ('sort' in fields) requireValid(['smart', 'due', 'priority', 'added'].includes(fields.sort!), 'Choose a supported order.')
      if (fields.ideas_bots || fields.ideas_bot !== undefined)
        requireValid(fields.ideas_bots?.length && fields.ideas_bots[0] === fields.ideas_bot &&
          fields.ideas_bots.every(known), 'Choose available Bots for task ideas.')
      if (fields.ideas_sources) requireValid(fields.ideas_sources.chat_bots.every(known), 'Choose available chat sources.')
      return { kind, fields, before: before as TaskPreferences }
    }
    case 'goal': {
      const { title, why, status, due, lead, helpers, review, adds, measure, milestones, known_to_all, color } =
        raw.fields
      requireValid(
        text(title, 200) && goalStates.includes(status),
        'Enter a goal title.',
      )
      requireValid(
        Array.isArray(helpers) &&
          helpers.length <= 5 &&
          new Set(helpers).size === helpers.length &&
          (lead === null || known(id(lead))) &&
          helpers.every((b) => b !== lead && known(id(b))),
        'Choose available Bots for this goal.',
      )
      requireValid(
        !review ||
          (!!lead &&
            Number.isInteger(review.day) &&
            review.day >= 0 &&
            review.day <= 6 &&
            validTime(review.time)),
        'Choose a lead, weekday and time for check-ins.',
      )
      requireValid(['ask', 'auto'].includes(adds) && typeof known_to_all === 'boolean')
      requireValid(!color || taskColors.includes(color), 'Choose a color from the list.')
      requireValid(
        !measure ||
          ([measure.start, measure.target, measure.now].every(Number.isFinite) &&
            measure.start !== measure.target),
        'Enter a target different from the starting value.',
      )
      const fields: GoalChange = {
        title: text(title, 200),
        why: text(why, 300),
        status,
        due: date(due),
        lead,
        helpers,
        adds,
        known_to_all,
        review: review ? { day: review.day, time: review.time } : null,
        ...(measure !== undefined && { measure: measure
          ? { start: measure.start, target: measure.target, now: measure.now, unit: text(measure.unit, 20),
              ...(measure.source !== undefined && { source: measureSource(measure.source, known) }) }
          : null }),
        milestones: goalMilestones(milestones),
        ...(color && { color }),
      }
      return { kind, fields, task: raw.task ? reference(raw.task) : undefined }
    }
    case 'goalAnswer':
      return { kind, task: reference(raw.task), fields: goalAnswer(raw.fields) }
    case 'deleteGoal':
      return { kind, id: id(raw.id) }
    case 'section': {
      const name = text(raw.section.name, 60),
        color = raw.section.color
      requireValid(
        name && Number.isSafeInteger(raw.rev) && raw.rev >= 0 && (!color || taskColors.includes(color)),
      )
      const { bot, icon, adds } = raw.section
      if (bot !== undefined) requireValid(bot === '' || known(id(bot)), 'Choose an available Bot.')
      if (adds !== undefined) requireValid(adds === 'auto' || adds === 'ask')
      if (icon !== undefined) requireValid(typeof icon === 'string' && /^[a-zA-Z0-9._-]{0,100}$/.test(icon))
      return {
        kind,
        rev: raw.rev,
        section: { id: id(raw.section.id), name, color: color || '', today: raw.section.today !== false,
          ...(icon !== undefined && { icon }), ...(bot !== undefined && { bot }), ...(adds && { adds }) },
        remove: raw.remove === true,
      }
    }
    case 'sectionOrder': {
      requireValid(Number.isSafeInteger(raw.rev) && raw.rev >= 0 && Array.isArray(raw.ids) &&
        raw.ids.length > 1 && raw.ids.length <= 256 && new Set(raw.ids).size === raw.ids.length)
      return { kind, rev: raw.rev, ids: raw.ids.map(id) }
    }
    case 'prepare': {
      requireValid(typeof raw.enabled === 'boolean')
      return { kind, task: reference(raw.task), enabled: raw.enabled }
    }
    case 'promote':
      return { kind, task: reference(raw.task), step: id(raw.step) }
    case 'idea': {
      requireValid(['add', 'start', 'dismiss'].includes(raw.action))
      return { kind, id: id(raw.id), action: raw.action }
    }
    case 'offer': {
      requireValid(['accept', 'decline', 'undo', 'move', 'leave'].includes(raw.action))
      const options: OfferOptions = {}
      for (const key of ['list', 'plan', 'in_goal'] as const) {
        if (key in raw) {
          requireValid(raw.action === 'accept' && typeof raw[key] === 'boolean')
          options[key] = raw[key]
        }
      }
      return { kind, id: id(raw.id), action: raw.action, ...options }
    }
    case 'batch':
    case 'delete': {
      requireValid(
        Array.isArray(raw.items) &&
          raw.items.length > 0 &&
          raw.items.length <= 200 &&
          new Set(raw.items.map((t) => t.id)).size === raw.items.length,
        'Choose up to 200 distinct tasks.',
      )
      if (kind === 'delete') return { kind, items: raw.items.map(reference) }
      return {
        kind,
        items: raw.items.map((t) => {
          const fields = serializeTaskFields(t.fields)
          requireValid(
            Object.keys(fields).every((k) =>
              ['section', 'due', 'status', 'priority', 'position'].includes(k),
            ),
          )
          return { ...reference(t), fields }
        }),
      }
    }
    default:
      throw new Error('Unsupported task operation.')
  }
}
