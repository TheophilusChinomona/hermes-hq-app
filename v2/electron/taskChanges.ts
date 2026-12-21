import { serializeTaskFields } from '../src/shared/tasks'
import {
  taskColors, ideaSources, type OfferOptions,
  validDay,
  type TaskChange,
  type TaskRef,
  type TaskPreferences,
  type GoalFields,
} from '../src/shared/taskActions'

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
// IPC values have to be validated again outside the renderer. Project only the
// exact writable fields. Historical activity and linked chats come from HQ.
export function taskChange(raw: TaskChange, known: (bot: string) => boolean): TaskChange {
  const { kind } = raw
  switch (kind) {
    case 'preferences': {
      const fields = preferences(raw.fields)
      const before = preferences(raw.before)
      requireValid(Object.keys(fields).every((k) => Object.hasOwn(before, k) ||
        ['ideas_sources', 'ideas_bot', 'ideas_bots', 'ideas_note'].includes(k)))
      if (fields.ideas_bots || fields.ideas_bot !== undefined)
        requireValid(fields.ideas_bots?.length && fields.ideas_bots[0] === fields.ideas_bot &&
          fields.ideas_bots.every(known), 'Choose available Bots for task ideas.')
      if (fields.ideas_sources) requireValid(fields.ideas_sources.chat_bots.every(known), 'Choose available chat sources.')
      return { kind, fields, before: before as TaskPreferences }
    }
    case 'goal': {
      const { title, why, status, due, lead, helpers, review, adds, measure, milestones, known_to_all } =
        raw.fields
      requireValid(
        text(title, 200) && ['active', 'paused', 'achieved', 'let_go'].includes(status),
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
      requireValid(
        !measure ||
          ([measure.start, measure.target, measure.now].every(Number.isFinite) &&
            measure.start !== measure.target),
        'Enter a target different from the starting value.',
      )
      requireValid(
        Array.isArray(milestones) &&
          milestones.length <= 30 &&
          new Set(milestones.map((m) => m.id)).size === milestones.length,
      )
      const fields: GoalFields = {
        title: text(title, 200),
        why: text(why, 300),
        status,
        due: date(due),
        lead,
        helpers,
        adds,
        known_to_all,
        review: review ? { day: review.day, time: review.time } : null,
        measure: measure
          ? { start: measure.start, target: measure.target, now: measure.now, unit: text(measure.unit, 20) }
          : null,
        milestones: milestones.map((m) => {
          requireValid(text(m.title, 120) && typeof m.done === 'boolean', 'Name each milestone.')
          return { id: id(m.id), title: text(m.title, 120), due: date(m.due), done: m.done }
        }),
      }
      return { kind, fields, task: raw.task ? reference(raw.task) : undefined }
    }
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
