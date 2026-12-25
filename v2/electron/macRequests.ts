import { millis, record, string } from '../src/shared/identity'
import {
  accessGrants,
  accessKinds,
  macRequests,
  macSharing,
  toggleGrant,
  type AccessGrant,
  type AccessKind,
  type MacMail,
  type MacRequest,
} from '../src/shared/macAccess'
import { validProfile } from './connection'

type Fields = Record<string, unknown>
export type DeviceRequest = { id: string; profile: string; op: MacRequest; created: number; args: Fields }
export type DeviceReply = {
  status: 'done' | 'failed' | 'unavailable'
  result?: Fields
  error?: string
  file?: { type: 'image/jpeg'; data: string; name: string }
}
export const unavailable = (error: string): DeviceReply => ({ status: 'unavailable', error })
export const failed = (error: string): DeviceReply => ({ status: 'failed', error })
export const validGrants = (value: unknown): value is AccessGrant[] => {
  if (
    !Array.isArray(value) ||
    value.length > accessGrants.length ||
    new Set(value).size !== value.length ||
    !value.every((key) => accessGrants.includes(key))
  )
    return false
  return value.every(
    (key) =>
      toggleGrant(value, key, true).length === value.length &&
      (key !== 'location.locked' || value.includes('location.city')),
  )
}
export function accessWire(grants: AccessGrant[]) {
  if (!validGrants(grants)) throw Error('Check which details you want to share.')
  const allowed = new Set<string>(grants)
  return Object.fromEntries(
    accessKinds
      .filter((kind) => grants.some((k) => k.startsWith(kind + '.')))
      .map((kind) => [
        kind,
        Object.fromEntries(
          Object.keys(macSharing[kind].choices).map((field) => [field, allowed.has(kind + '.' + field)]),
        ),
      ]),
  )
}

function fits(value: unknown, bytes: number) {
  try {
    return Buffer.byteLength(JSON.stringify(value)) <= bytes
  } catch {
    return false
  }
}

export function requestOf(raw: unknown): DeviceRequest | undefined {
  const { id, op, profile, created, args: input } = record(raw)
  // Keep unsupported or oversized files out of the ledger and report the
  // entire draft as invalid. Never silently drop one of its attachments.
  const args =
    op === 'drafts.create' &&
    record(input).kind === 'email' &&
    (Object.hasOwn(record(input), 'attachment') || (Object.hasOwn(record(input), 'attachments') && !inlineFiles(record(input).attachments)))
      ? { kind: 'email', attachments: true }
      : input
  if (
    typeof id !== 'string' ||
    !/^[a-f0-9]{32}$/.test(id) ||
    typeof op !== 'string' ||
    !Object.hasOwn(macRequests, op) ||
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    !fits(args, op === 'drafts.create' && Array.isArray(record(args).attachments) ? 160000 : 16384) ||
    (profile !== undefined &&
      profile !== '' &&
      (typeof profile !== 'string' || !validProfile(profile) || profile === 'all' || profile.length > 64))
  )
    return
  return {
    id,
    op: op as MacRequest,
    profile: string(profile) || 'default',
    created: Math.round(millis(created)),
    args: record(args),
  }
}
const required: Partial<Record<MacRequest, AccessGrant>> = {
  'reminders.list': 'reminders.read',
  'reminders.create': 'reminders.write',
  'reminders.update': 'reminders.write',
  'calendar.list': 'calendar.read',
  'calendar.create': 'calendar.write',
  'photos.search': 'photos.find',
  'photos.get': 'photos.send',
  'alarms.set': 'alarms.set',
  'alarms.timer': 'alarms.set',
  'alarms.list': 'alarms.set',
  'alarms.cancel': 'alarms.set',
  'music.now': 'music.nowPlaying',
  'music.control': 'music.control',
}
const levels = ['city', 'address', 'exact']
export function scopesFor(r: DeviceRequest, grants: AccessGrant[], visible: boolean) {
  const kind = r.op.split('.')[0] as AccessKind
  const needed = required[r.op]
  if (needed && !grants.includes(needed)) return []
  if (r.op === 'drafts.create') {
    const { kind: draft } = r.args
    return (draft === 'email' || draft === 'text') && grants.includes(`drafts.${draft}`) ? [draft] : []
  }
  if (r.op === 'photos.get' && !grants.includes('photos.find')) return []
  const scopes = grants.filter((key) => key.startsWith(kind + '.')).map((key) => key.split('.')[1])
  if (kind === 'location') {
    if (!scopes.includes('city') || (!visible && !scopes.includes('locked'))) return []
    const precision = r.args.precision === undefined ? 'exact' : string(r.args.precision)
    if (!levels.includes(precision)) return []
    return scopes.filter((key) => key === 'locked' || levels.indexOf(key) <= levels.indexOf(precision))
  }
  if (kind === 'contacts' && r.args.fields !== undefined) {
    const fields = r.args.fields
    return Array.isArray(fields) ? scopes.filter((scope) => fields.includes(scope)) : []
  }
  return scopes
}

// Reject malformed filters before a missing/invalid target can turn into a
// broad query or a write to the default calendar. Swift resolves local dates.
type Check = (value: unknown) => boolean
const text =
  (max = 500, empty = false): Check =>
  (value) =>
    typeof value === 'string' && !value.includes('\0') && value.length <= max && (empty || !!value.trim())
const bool: Check = (value) => typeof value === 'boolean'
const number: Check = (value) => typeof value === 'number' && Number.isFinite(value)
const date: Check = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:?\d\d)?)?$/.test(value)
const priority: Check = (value) => ['none', 'low', 'medium', 'high'].includes(string(value))
const valid = (args: Fields, rules: Record<string, Check>) =>
  Object.entries(args).every(([key, value]) => Object.hasOwn(rules, key) && rules[key](value))
const near: Check = (value) => {
  const place = record(value)
  return (
    valid(place, { latitude: number, longitude: number, radius_km: number }) &&
    typeof place.latitude === 'number' &&
    Math.abs(place.latitude) <= 90 &&
    typeof place.longitude === 'number' &&
    Math.abs(place.longitude) <= 180
  )
}
const filters = { search: text(), limit: Number.isSafeInteger }
const reminder = { title: text(200), notes: text(2000, true), priority }
export function validArguments({ op, args }: DeviceRequest) {
  switch (op) {
    case 'contacts.search':
      return (
        valid(args, {
          query: text(120),
          fields: (fields) =>
            Array.isArray(fields) &&
            fields.every((key) => typeof key === 'string' && Object.hasOwn(macSharing.contacts.choices, key)),
        }) && 'query' in args
      )
    case 'location.get':
      return valid(args, { precision: (value) => levels.includes(string(value)) })
    case 'reminders.list':
      return valid(args, {
        ...filters,
        list: text(),
        include_completed: bool,
        due_after: date,
        due_before: date,
      })
    case 'reminders.create':
      return valid(args, { ...reminder, list: text(), due: date }) && 'title' in args
    case 'reminders.update':
      return (
        valid(args, {
          ...reminder,
          id: text(),
          completed: bool,
          due: (value) => value === null || date(value),
        }) &&
        'id' in args &&
        Object.keys(args).length > 1
      )
    case 'calendar.list':
      return valid(args, { ...filters, calendar: text(), start: date, end: date })
    case 'calendar.create':
      return (
        valid(args, {
          title: text(200),
          start: date,
          end: date,
          calendar: text(),
          all_day: bool,
          notes: text(2000, true),
          location: text(500, true),
        }) &&
        'title' in args &&
        'start' in args
      )
    case 'photos.search':
      return valid(args, {
        start: date,
        end: date,
        favorites: bool,
        near,
        limit: Number.isSafeInteger,
        media: (value) => ['any', 'photo', 'video', 'screenshot', 'live'].includes(string(value)),
      })
    case 'photos.get':
      return valid(args, { id: text(200), max_pixels: Number.isSafeInteger }) && 'id' in args
    case 'music.now':
      return !Object.keys(args).length
    case 'music.control':
      return valid(args, {
        action: value => ['play', 'pause', 'previous', 'next'].includes(string(value).toLowerCase()),
        query: text(120),
      }) && 'action' in args && (args.query === undefined || string(args.action).toLowerCase() === 'play')
    // The alarm list checks its own fields, and says which one is wrong.
    case 'alarms.set':
    case 'alarms.timer':
    case 'alarms.list':
    case 'alarms.cancel':
      return true
    case 'drafts.create':
      if (args.kind === 'text') return args.attachments === undefined || (Array.isArray(args.attachments) && !args.attachments.length)
      return Object.keys(args).every((key) => ['kind', 'to', 'cc', 'subject', 'body', 'attachments'].includes(key)) &&
        (args.attachments === undefined || !!inlineFiles(args.attachments))
  }
}

function recipients(value: unknown, optional = false): string[] {
  if (value === undefined && optional) return []
  if (!Array.isArray(value) || (!optional && !value.length) || value.length > 20)
    throw Error('Check the recipients.')
  return value.map((item) => {
    if (
      typeof item !== 'string' ||
      item.length > 254 ||
      /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(item) ||
      !/^[-+a-z0-9._%]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(item.trim())
    )
      throw Error('Check the recipients.')
    return item.trim()
  })
}
// Inline data only. Keep the entire request below the native bridge limit.
type InlineFile = { name: string; bytes: number; data: string }
export type StoredMail = Omit<MacMail, 'attachments'> & { attachments?: InlineFile[] }
function inlineFiles(value: unknown): InlineFile[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 5) return
  const names = new Set<string>()
  const files: InlineFile[] = []
  let total = 0
  for (const raw of value) {
    const { name, data } = record(raw)
    if (Object.keys(record(raw)).length !== 2 || typeof name !== 'string' ||
        !/^[a-z0-9_-][a-z0-9_ -]{0,95}\.(?:txt|pdf|png|jpe?g|csv)$/i.test(name) ||
        names.has(name.toLowerCase()) || typeof data !== 'string' || !data || data.length > 131072) return
    const bytes = Buffer.from(data, 'base64')
    if (!bytes.length || bytes.toString('base64') !== data || (total += bytes.length) > 98304) return
    names.add(name.toLowerCase())
    files.push({ name, bytes: bytes.length, data })
  }
  return files
}
/** A text message goes to phone numbers, Apple accounts or names that Messages knows. */
function textDraft(r: DeviceRequest): StoredMail {
  const to = (Array.isArray(r.args.to) ? r.args.to : []).filter((v) => typeof v === 'string' && v.trim()).slice(0, 20).map((v: string) => v.trim())
  // The iPhone keeps the same amount.
  const body = [...string(r.args.body).trim()].slice(0, 10_000).join('')
  if (r.op !== 'drafts.create' || !validArguments(r) || !to.length ||
      to.some((who) => who.length > 254 || /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(who)) ||
      !body || body.length > 12000 || body.includes('\0')) throw Error('Check the draft.')
  return { id: r.id, kind: 'text', at: Date.now(), profile: r.profile, to, cc: [], subject: '', body }
}
export function mailDraft(r: DeviceRequest): StoredMail {
  if (r.args.kind === 'text') return textDraft(r)
  const args = r.args
  const subject = string(args.subject),
    body = string(args.body)
  if (
    r.op !== 'drafts.create' ||
    !validArguments(r) ||
    args.kind !== 'email' ||
    (args.subject !== undefined && typeof args.subject !== 'string') ||
    !body.trim() ||
    body.length > 12000 ||
    subject.length > 500 ||
    /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(subject) ||
    body.includes('\0')
  )
    throw Error('Check the draft.')
  return {
    id: r.id,
    at: Date.now(),
    profile: r.profile,
    to: recipients(args.to),
    cc: recipients(args.cc, true),
    ...(args.attachments !== undefined && { attachments: inlineFiles(args.attachments) }),
    subject,
    body,
  }
}

function pick(raw: unknown, keys: string[]) {
  return Object.fromEntries(
    Object.entries(record(raw)).filter(
      ([key, value]) =>
        keys.includes(key) && (typeof value === 'string' || typeof value === 'boolean' || number(value)),
    ),
  )
}

// The native implementation enforces these boundaries too. Project the
// response again here, immediately before it can cross the gateway boundary.
function contact(raw: unknown, scopes: string[]): Fields {
  const person = record(raw)
  const row = pick(person, ['name', 'organization', ...(scopes.includes('birthday') ? ['birthday'] : [])])
  for (const [scope, key] of [
    ['phone', 'phones'],
    ['email', 'emails'],
    ['address', 'addresses'],
  ]) {
    const values = person[key]
    if (scopes.includes(scope) && Array.isArray(values))
      row[key] = values.slice(0, 20).map((item) => pick(item, ['label', 'value']))
  }
  return row
}

const eventFields = ['id', 'title', 'start', 'end', 'all_day', 'location', 'notes', 'calendar']
const reminderFields = ['id', 'title', 'notes', 'list', 'due', 'priority', 'completed', 'completed_at']
function photo(raw: unknown): Fields {
  const item = pick(raw, ['id', 'date', 'kind', 'width', 'height', 'favorite', 'duration_s'])
  const { latitude, longitude } = record(record(raw).place)
  if (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  ) {
    item.place = {
      latitude: Math.round(latitude * 1000) / 1000,
      longitude: Math.round(longitude * 1000) / 1000,
    }
  }
  return item
}
function list(
  fields: Fields,
  key: string,
  limit: number,
  project: (item: unknown) => Fields,
  directory?: string,
): DeviceReply {
  const rows = fields[key]
  if (!Array.isArray(rows)) return failed('The Mac could not return a list.')
  const items = rows.slice(0, limit).map(project)
  const result: Fields = { [key]: items, count: items.length }
  if (fields.more === true || rows.length > limit) result.more = true
  if (directory && Array.isArray(fields[directory]))
    result[directory] = fields[directory].filter((item) => typeof item === 'string').slice(0, 200)
  return { status: 'done', result }
}

function location(result: Fields, scopes: string[]): Fields {
  const approximate = result.precision === 'approximate' || result.approximate === true
  const precision = approximate && result.precision !== 'city' ? 'approximate' : string(result.precision)
  if (precision !== 'approximate' && (!levels.includes(precision) || !scopes.includes(precision)))
    throw Error()
  const place = pick(result.place, [
    'city',
    'region',
    'country',
    ...(['address', 'exact'].includes(precision) ? ['address'] : []),
  ])
  const reply: Fields = { ...pick(result, ['at', 'timezone']), precision, place }
  if (precision === 'approximate') {
    reply.approximate = true
    reply.note = 'Precise Location is off on this Mac. Only an approximate area is available.'
  }
  if (precision === 'exact')
    reply.coordinates = pick(result.coordinates, ['latitude', 'longitude', 'accuracy_m'])
  return reply
}

export function nativeReply(raw: unknown, request: DeviceRequest, scopes: string[]): DeviceReply {
  const { op, args } = request
  const { status, result, file, error } = record(raw)
  if (status === 'unavailable') return unavailable('Check permissions in System Settings on this Mac.')
  if (status !== 'done') {
    const reason: Record<string, string> = {
      input: 'Check the request details and try again.',
      missing: 'The selected item or list is no longer available.',
      busy: 'The request took too long. Try again.',
      large: 'Try narrowing your search or requesting a smaller image.',
    }
    return failed(
      typeof error === 'string' && Object.hasOwn(reason, error)
        ? reason[error]
        : 'The Mac could not complete this request.',
    )
  }
  if (!result || typeof result !== 'object' || Array.isArray(result) || !fits(result, 60000))
    return failed('The result was too large or unavailable. Try narrowing your search.')
  const fields = record(result)
  if (op === 'music.control' || op === 'music.now') {
    if (op === 'music.control' && !scopes.includes('control')) return unavailable('Playback controls are off.')
    if (!scopes.includes('nowPlaying')) return op === 'music.control'
      ? { status: 'done', result: { action: string(args.action).toLowerCase() } }
      : unavailable('Song details are off.')
    const state = string(fields.state)
    if (!['playing', 'paused', 'stopped'].includes(state)) return failed('Check playback in Music.')
    const item = pick(fields.item, ['title', 'artist', 'album', 'duration_s', 'position_s'])
    return { status: 'done', result: { state, ...(typeof item.title === 'string' ? { item } : {}) } }
  }
  if (op === 'contacts.search') return list(fields, 'contacts', 10, (row) => contact(row, scopes))
  if (op === 'photos.search') return list(fields, 'photos', 50, photo)
  if (op === 'calendar.list') return list(fields, 'events', 100, (row) => pick(row, eventFields), 'calendars')
  if (op === 'reminders.list')
    return list(fields, 'reminders', 100, (row) => pick(row, reminderFields), 'lists')
  if (op === 'location.get') return { status: 'done', result: location(fields, scopes) }
  if (op === 'calendar.create' || op === 'reminders.create' || op === 'reminders.update') {
    const key = op === 'calendar.create' ? 'event' : 'reminder'
    const item = record(fields[key])
    if (!string(item.id) || (op === 'reminders.update' && item.id !== args.id))
      return failed('Check the item on this Mac before trying again.')
    const keys = key === 'event' ? eventFields : reminderFields
    return { status: 'done', result: { [key]: scopes.includes('read') ? pick(item, keys) : { id: item.id } } }
  }
  if (op === 'photos.get') {
    const data = string(record(file).data)
    const invalid = failed('The photo could not be prepared on this Mac.')
    if (data.length > 4 * 1024 * 1024 || !data.startsWith('/9j/') || fields.type !== 'image/jpeg')
      return invalid
    const bytes = Buffer.from(data, 'base64')
    if (
      bytes.toString('base64') !== data ||
      bytes.at(-2) !== 0xff ||
      bytes.at(-1) !== 0xd9 ||
      fields.bytes !== bytes.length ||
      record(fields.photo).id !== args.id
    )
      return invalid
    return {
      status: 'done',
      result: {
        type: 'image/jpeg',
        bytes: bytes.length,
        photo: photo(fields.photo),
      },
      file: { type: 'image/jpeg', name: 'photo.jpg', data },
    }
  }
  return failed('The Mac could not complete this request.')
}
