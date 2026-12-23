import { record, string } from '../../src/shared/identity'
import type { ClawField } from '../../src/shared/clawTools'
import { maskSecrets } from '../../src/shared/maskSecrets'

export type Data = Record<string, unknown>
export type Values = Record<string, string>
export const rows = (value: unknown) => (Array.isArray(value) ? value.slice(0, 1000).map(record) : [])
export const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string' && !!s.trim()) : []
export const scalar = (value: unknown) =>
  typeof value === 'number' || typeof value === 'boolean' ? String(value) : string(value)
export const text = (value: unknown) => scalar(value).trim()
export const parts = (...values: unknown[]) => values.map(text).filter(Boolean).join(' · ')
export const at = (value: unknown, ...keys: string[]) =>
  keys.reduce<unknown>((prev, k) => record(prev)[k], value)
export const label = (row: Data, ...keys: string[]) => keys.map((key) => text(row[key])).find(Boolean) || ''
export const lines = (value: string) =>
  value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
export const date = (v: unknown) => {
  const n = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : Date.parse(string(v))
  return Number.isFinite(n) && n > 0 ? new Date(n).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''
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
export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 18) return '[more]'
  if (typeof value === 'string') return safe(value, 64000)
  if (Array.isArray(value)) return value.slice(0, 500).map((v) => scrub(v, depth + 1))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 500)
      .map(([k, v]) => [k, sensitive(k) ? '[redacted]' : scrub(v, depth + 1)]),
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
export function selected(field: ClawField, value: string): number[] {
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
  if (!field.optional && !a.length) throw Error('Select at least one item.')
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
  for (const field of fields) {
    if (!validKey(field.key)) throw Error('This form is unavailable.')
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
    result[field.key] = field.kind === 'checklist' ? JSON.stringify(selected(field, value)) : value
  }
  return result
}
