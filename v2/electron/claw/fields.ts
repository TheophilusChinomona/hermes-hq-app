import { record, string } from '../../src/shared/identity'
import { fieldShown, type ClawField, type ClawRow } from '../../src/shared/clawTools'
import { maskSecrets } from '../../src/shared/maskSecrets'

export type Data = Record<string, unknown>
export type Values = Record<string, string>
export const rows = (value: unknown) => (Array.isArray(value) ? value.slice(0, 1000).map(record) : [])
export const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string' && !!s.trim()) : []
export const scalar = (value: unknown) =>
  typeof value === 'number' || typeof value === 'boolean' ? String(value) : string(value)
export const text = (value: unknown) => scalar(value).trim()
// A bare true or false says nothing without its question, so it never joins a list.
export const parts = (...values: unknown[]) =>
  values.map((v) => (typeof v === 'boolean' ? '' : text(v))).filter(Boolean).join(' · ')
export const at = (value: unknown, ...keys: string[]) =>
  keys.reduce<unknown>((prev, k) => record(prev)[k], value)
export const label = (row: Data, ...keys: string[]) => keys.map((key) => text(row[key])).find(Boolean) || ''
export const count = (n: unknown, one: string, many = one + 's') => {
  const total = Math.max(0, Number(n) || 0)
  return total.toLocaleString() + ' ' + (total === 1 ? one : many)
}
// For a list where nothing is not worth saying.
export const some = (n: unknown, one: string, many?: string) => (Number(n) > 0 ? count(n, one, many) : '')
// The gateway’s own word for a state, read as words: not_ready becomes Not ready.
export const sentence = (value: unknown) => {
  const words = text(value).replace(/[_-]+/g, ' ').trim()
  return words && words[0].toUpperCase() + words.slice(1)
}
type Chip = NonNullable<ClawRow['status']>
const states: [string, Chip['tone'], string[]][] = [
  ['Ready', 'good', ['ready', 'available', 'healthy', 'loaded', 'valid']],
  ['Connected', 'good', ['connected', 'online']],
  ['Succeeded', 'good', ['ok', 'success', 'succeeded', 'passed']],
  ['Complete', 'good', ['completed', 'complete', 'done']],
  ['Approved', 'good', ['approved', 'applied', 'allowed']],
  ['Active', 'good', ['active']],
  ['Running', 'good', ['running', 'in-progress', 'started', 'updating']],
  ['Failed', 'bad', ['failed', 'error', 'failure', 'unhealthy', 'crashed']],
  ['Timed out', 'bad', ['timeout', 'timed-out']],
  ['Expired', 'bad', ['expired']],
  ['Missing', 'bad', ['missing']],
  ['Pending', 'wait', ['pending', 'queued', 'waiting']],
  ['Expires soon', 'wait', ['expiring', 'expiring-soon']],
  ['Degraded', 'wait', ['degraded', 'warning']],
  ['Not started', undefined, ['todo', 'not-started']],
  ['Skipped', undefined, ['skipped']],
  ['Off', undefined, ['off', 'disabled']],
  ['On', 'good', ['on', 'enabled']],
  ['Offline', undefined, ['offline', 'disconnected']],
]
const chips = new Map(states.flatMap(([label, tone, words]) => words.map((w) => [w, { label, tone }] as const)))
/** A state as the label at the end of a row. A word HQ does not know is shown as the gateway wrote it. */
export function chip(value: unknown): Chip | undefined {
  const word = text(value)
  if (!word) return
  return chips.get(word.toLowerCase().replace(/[\s_]+/g, '-')) ?? { label: sentence(safe(word, 40)) }
}
export const setupChip = (d: Data): Chip =>
  d.available === true || d.configured === true
    ? { label: 'Ready', tone: 'good' }
    : { label: d.installed === false ? 'Not installed' : 'Needs setup' }
export const lines = (value: string) =>
  value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
const nearby = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const midnight = (n: number) => new Date(n).setHours(0, 0, 0, 0)
// Today, yesterday and tomorrow by name. The year only when it is another one.
// Inside a sentence the day keeps a small letter: Next tomorrow, 9:00 AM.
export function when(n: number, now = Date.now(), inside = false) {
  const day = new Date(n)
  const away = Math.round((midnight(n) - midnight(now)) / 86400000)
  const time = day.toLocaleTimeString(undefined, { timeStyle: 'short' })
  if (Math.abs(away) > 1)
    return day.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      ...(day.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }),
      hour: 'numeric',
      minute: '2-digit',
    })
  const name = nearby.format(away, 'day')
  return (inside ? name : name.charAt(0).toLocaleUpperCase() + name.slice(1)) + ', ' + time
}
const moment = (v: unknown) => {
  const n = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : Date.parse(string(v))
  return Number.isFinite(n) && n > 0 ? n : 0
}
/** A day as a heading: Today, Yesterday, then the date. */
export function dayName(v: unknown, now = Date.now()) {
  const n = moment(v)
  if (!n) return 'Undated'
  const away = Math.round((midnight(n) - midnight(now)) / 86400000)
  if (Math.abs(away) <= 1) return when(n, now).replace(/, [^,]*$/, '')
  return new Date(n).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(new Date(n).getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }),
  })
}
export const size = (n: unknown) => {
  if (typeof n !== 'number' || n < 0 || !Number.isFinite(n)) return ''
  const order = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return Number((n / 1024 ** order).toFixed(1)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][order]
}
export const date = (v: unknown) => {
  const n = moment(v)
  return n ? when(n) : ''
}
/** The same after a word, such as Next or Expires. Empty when there is no date. */
export const dated = (word: string, v: unknown) => {
  const n = moment(v)
  return n ? word + ' ' + when(n, Date.now(), true) : ''
}
// OpenClaw selectors must identify an agent without truncation or Unicode folding.
export const validAgentId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) &&
  !Object.hasOwn(Object.prototype, id) && id !== 'prototype'
export const validKey = (k: string) =>
  !!k && k.length <= 512 && !['__proto__', 'constructor', 'prototype'].includes(k) && !/[\x00-\x1f]/.test(k)
export function pathPatch(path: string[], value: unknown): Data {
  if (!path.length || path.length > 30 || path.some((k) => !validKey(k)))
    throw Error('Choose a valid configuration path.')
  return path.reduceRight<unknown>((object, key) => ({ [key]: object }), value) as Data
}
const keyWords = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[-_./:\s]+/g, ' ')
    .trim()
const tokenCountKey =
  /^(?:(?:max|min|total|context|input|output|cached?|cache(?:read|write)|prompt|completion|reasoning|cumulative)+)tokens(?:fresh|limit|used|remaining|per\w+)?$/i
export const sensitive = (key: string) => {
  const compact = key.replace(/[-_]/g, '')
  const words = keyWords(key)
  if (!tokenCountKey.test(compact) && /tokens?/i.test(compact)) return true
  return (
    /(?:passwd|password|secret|passphrase|credentials?|cookie|apikey|privatekey|signingkey|clientcert|accesskey|webhookurl|jwt|setupcode|viewticket|authorization|bearer|authheader|^keymaterial$|clientkey|^args$|^headers$|^env$)/i.test(
      compact,
    ) || /\b(?:pat|pass)\d*\b/i.test(words)
  )
}
export const sensitiveEnv = (key: string) =>
  sensitive(key) || /\b(?:key|o?auth|cert(?:ificate)?|private|signing|webhook)\d*\b/i.test(keyWords(key))
export const safe = (raw: unknown, limit = 4000) =>
  maskSecrets(scalar(raw))
    .replace(
      /([?&#](?:openclaw_portal|access_token|refresh_token|id_token|auth_token|session_token|token|bt|ticket|api_key|apikey|key|secret|password|auth|jwt|code|sig|signature|x-amz-[\w-]+)=)[^&\s#"'<>)]*/gi,
      '$1[redacted]',
    )
    .replace(/\x00/g, '')
    .slice(0, limit)
// `all` keeps every entry, for an answer the person asked to see whole.
export function scrub(value: unknown, depth = 0, all = false): unknown {
  if (depth > (all ? 100 : 18)) return '[more]'
  if (typeof value === 'string') return safe(value, all ? Infinity : 64000)
  if (Array.isArray(value)) return (all ? value : value.slice(0, 500)).map((v) => scrub(v, depth + 1, all))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, all ? undefined : 500)
      .map(([k, v]) => [k, sensitive(k) ? '[redacted]' : scrub(v, depth + 1, all)]),
  )
}
export const pretty = (v: unknown) => JSON.stringify(scrub(v) ?? null, null, 2).slice(0, 128000)
export const textField = (
  key: string,
  label: string,
  value: unknown = '',
  optional = false,
  help?: string,
): ClawField => ({ key, label, kind: 'text', initial: scalar(value), optional, help })
export const longField = (
  key: string,
  label: string,
  value: unknown = '',
  optional = false,
  help?: string,
  limit = 20000,
): ClawField => ({ ...textField(key, label, value, optional, help), kind: 'long', limit })
export const secretField = (key: string, label: string, optional = false, help?: string): ClawField => ({
  key,
  label,
  kind: 'secret',
  limit: 16384,
  optional,
  help,
})
export const toggle = (key: string, label: string, value: unknown = false, help?: string): ClawField => ({
  key,
  label,
  kind: 'toggle',
  initial: value === true ? 'true' : 'false',
  help,
})
export const pick = (
  key: string,
  label: string,
  options: (string | [string, string])[],
  initial?: string,
  help?: string,
): ClawField => {
  const pairs = options.map((p): [string, string] => (typeof p === 'string' ? [p, p] : p))
  return {
    key,
    label,
    kind: 'select',
    options: pairs,
    initial: pairs.some(([k]) => k === initial) ? initial : pairs[0]?.[0],
    help,
  }
}
export const ours = <T extends object>(item: T): T & { ours: true } => ({ ...item, ours: true })
export const numberField = (key: string, label: string, value: unknown, optional = false): ClawField => ({
  ...textField(key, label, value, optional),
  kind: 'number',
})
export function integer(value: string, min = 0, max = 1000000) {
  const result = Number(value)
  if (!Number.isSafeInteger(result) || result < min || result > max)
    throw Error('Enter a whole number from ' + min + ' to ' + max + '.')
  return result
}
export const checklist = (
  key: string,
  label: string,
  choices: NonNullable<ClawField['choices']>,
  initial: number[] = [],
  optional = false,
): ClawField => ({
  key,
  label,
  choices,
  kind: 'checklist',
  initial: JSON.stringify(initial),
  limit: 128000,
  optional,
})
// Every choice once, in the sequence the person chose.
export const orderField = (
  key: string,
  label: string,
  choices: NonNullable<ClawField['choices']>,
  help?: string,
): ClawField => ({
  key,
  label,
  choices,
  kind: 'order',
  initial: JSON.stringify(choices.map((_, i) => i)),
  limit: 128000,
  help,
})
export function selected(field: ClawField, value: string, ordered = false): number[] {
  let a: unknown
  try {
    a = JSON.parse(value)
  } catch {
    throw Error('Check the selected items.')
  }
  const n = field.choices?.length ?? 0
  if (
    !Array.isArray(a) ||
    a.length > n ||
    a.some((i) => !Number.isSafeInteger(i) || i >= n || i < 0) ||
    new Set(a).size !== a.length
  )
    throw Error('The available items changed. Refresh the list.')
  if (ordered && a.length !== n) throw Error('The available items changed. Refresh the list.')
  if (!field.optional && !a.length) throw Error('Select at least one item.')
  if (ordered) return a
  return a.sort((i, j) => i - j)
}
export function cleanField(field: ClawField): ClawField {
  if (field.kind === 'secret' || field.private)
    return { ...field, label: safe(field.label), initial: undefined, help: safe(field.help) }
  const initial = safe(field.initial, field.limit || 2048)
  if (field.initial && initial !== field.initial)
    throw Error('This field contains protected or oversized text. Edit it on the gateway.')
  return {
    ...field,
    label: safe(field.label),
    help: safe(field.help),
    initial,
    placeholder: field.placeholder && safe(field.placeholder),
    suggest: field.suggest?.filter((s) => safe(s, 200) === s).slice(0, 200),
    complete: field.complete?.filter((s) => safe(s, 200) === s).slice(0, 2000),
    choices: field.choices?.map((item) => ({
      label: safe(item.label, 512),
      group: safe(item.group),
      detail: safe(item.detail, 2000),
    })),
    options: field.options?.map(([id, name]) => {
      if (safe(id) !== id) throw Error('This choice contains protected information.')
      return [id, safe(name)] as [string, string]
    }),
  }
}
export function readFields(fields: ClawField[], raw: unknown) {
  const obj = record(raw),
    result: Values = Object.create(null)
  if (Object.keys(obj).some((k) => !fields.some((f) => f.key === k)))
    throw Error('This form changed. Refresh and try again.')
  const entered: Values = Object.create(null)
  for (const [key, value] of Object.entries(obj)) if (typeof value === 'string') entered[key] = value
  for (const field of fields) {
    if (!validKey(field.key)) throw Error('This form is unavailable.')
    // A question that was not asked has no answer, whatever the form kept.
    if (!fieldShown(field, fields, entered)) {
      result[field.key] = field.kind === 'toggle' ? 'false' : field.kind === 'checklist' ? '[]' : ''
      continue
    }
    const raw = Object.hasOwn(obj, field.key) ? obj[field.key] : (field.initial ?? '')
    if (
      typeof raw !== 'string' ||
      raw.length > (field.limit || 2048) ||
      /\x00/.test(raw) ||
      (field.kind !== 'long' && /[\r\n]/.test(raw))
    )
      throw Error('Check ' + field.label + '.')
    const value = field.kind === 'long' || field.verbatim ? raw : raw.trim()
    if (!value.trim() && !field.optional) throw Error('Enter ' + field.label + '.')
    if (field.options && !field.options.some(([key]) => key === value))
      throw Error('Choose ' + field.label + '.')
    if (field.kind === 'toggle' && !['true', 'false'].includes(value))
      throw Error('Check ' + field.label + '.')
    if (field.kind === 'number' && value && !Number.isFinite(Number(value)))
      throw Error('Enter a valid number.')
    result[field.key] =
      field.kind === 'checklist' || field.kind === 'order'
        ? JSON.stringify(selected(field, value, field.kind === 'order'))
        : value
  }
  return result
}
