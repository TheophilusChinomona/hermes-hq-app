import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { BackupChange } from '../src/shared/gatewayBackup'
import { maskSecrets } from '../src/shared/maskSecrets'
import { record } from '../src/shared/identity'

type Row = Record<string, unknown>
const own = Object.hasOwn
const object = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v)
export const backupBytes = 2 * 1024 * 1024
export const placeholder = '«left out of this export»'
const omitted = (s: string) =>
  s.includes(placeholder) || /^\s*(?:«redacted|[•*]{3,}|\[(?:hidden|redacted|secret)\]|<redacted>)/i.test(s)
const reference = (s: string) => /^\$\{[A-Za-z_]\w*\}$/.test(s)
const reserved = new Set(['__proto__', 'constructor', 'prototype'])
const invalid = 'Choose a Hermes settings JSON file for this gateway.'
export function checkConfig(input: unknown): asserts input is Row {
  if (!object(input) || !Object.keys(input).length) throw Error(invalid)
  let count = 0
  function walk(v: unknown, depth: number) {
    if (++count > 72000 || depth > 48) throw Error('This settings document is too large or deeply nested.')
    if (Array.isArray(v)) {
      for (const item of v) walk(item, depth + 1)
    } else if (object(v)) {
      for (const [key, next] of Object.entries(v)) {
        if (reserved.has(key) || !key || key.length > 512 || /[\x00-\x1f]/.test(key)) throw Error(invalid)
        walk(next, depth + 1)
      }
    } else if (typeof v === 'number' && !Number.isFinite(v)) throw Error(invalid)
  }
  walk(input, 0)
}
export function readGatewayFile(input: Buffer) {
  if (input.length > backupBytes) throw Error('Choose a settings file up to 2 MB.')
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input))
  } catch {
    throw Error(invalid)
  }
  checkConfig(value)
  if (value.format === 'hq-bot.preferences')
    throw Error(
      'This is a local Mac preferences backup. Open Settings → Backup & recovery → Back up appearance, layout and pins to import it.',
    )
  return value
}
export const fingerprint = (value: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        object(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
const locationName = /(?:_env(?:_?(?:var|name))?|_store|_backend)$/i
const sensitiveName =
  /authorization|api[\s_-]?key|private[\s_-]?key|access[\s_-]?key|client[\s_-]?key|signing[\s_-]?key|token|secret|passwd|password|passphrase|credential|bearer|cookie|session[_-]?id|webhook[_-]?url|^(?:key|auth|pwd|pin)$/i
const connectorSecret =
  /key|token|secret|passw(?:or)?d|authorization|cookie|credential|bearer|password|passphrase/i
const mapName = /^(?:headers?|env(?:ironment)?|extra_headers|query_params|auth_headers|cookies|credentials)$/i
function privateName(key: string, connector: boolean) {
  return !locationName.test(key) && (sensitiveName.test(key) || (connector && connectorSecret.test(key)))
}
const secretField = (s: string) =>
  /^(?:[-\w]+[\s_-])?(?:key|token|secret|password|credential|cookie|auth|bearer|header|passphrase|pwd)s?$/i.test(
    s,
  )
const queryName =
  /^(?:auth|sig|signature|code|session(?:[-_]?id)?|hmac|hash|access|customer[-_]?id|user[-_]?id|jwt|ticket|sso|state|credentials?|oauth|key|pass|password|login|device|t|s|k)$/i
function privateURL(s: string) {
  for (const [entry] of s.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi)) {
    let url: URL
    try {
      url = new URL(entry)
    } catch {
      return true
    }
    if (
      url.username ||
      url.password ||
      url.hash ||
      [...url.searchParams].some(([k]) => queryName.test(k) || connectorSecret.test(k))
    )
      return true
    if (/\/(?:hooks?|webhooks?|token|auth|invite|bot\d+:)(?:\/|[a-z0-9._-]{8})/i.test(url.pathname))
      return true
  }
  return false
}
export function maskedText(s: string, connector = false) {
  if (!s || reference(s)) return s
  if (
    omitted(s) ||
    maskSecrets(s) !== s ||
    privateURL(s) ||
    /(?:^|\s)(?:--?[\w-]*(?:key|auth|headers?|cookie|pass(?:wd|word|phrase)?|credentials?|bearer|pin)|-[Hup])\s*[:=]\s*\S|^(?:key|api[-_]?key|passwd|pwd|passphrase|password)\s*[:=]\s*\S/i.test(
      s,
    ) ||
    (connector && /^--?[\w-]+=\S/.test(s) && privateName(s.split('=')[0], true)) ||
    /(?:^|\s)(?:--?)?[\w-]*(?:secret|api[_-]?key|password|credential|token|bearer|cookie|authorization|auth)\s*(?::|=|\s)\s*\S+/i.test(
      s,
    ) ||
    (connector &&
      /(?:\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b)|(?=\b[a-z0-9]{16,}\b)(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]+/i.test(
        s,
      ))
  )
    return placeholder
  return s
}
type Mask = { private?: boolean; connector?: boolean; map?: boolean; numericSecret?: boolean }
function child(key: string, parent: Mask = {}): Mask {
  const connector = !!parent.connector || key === 'mcp_servers'
  return {
    connector,
    private:
      !!parent.private ||
      (!!parent.map && !/^(?:content-type|accept(?:-[a-z]+)?)$/i.test(key)) ||
      privateName(key, connector),
    map: mapName.test(key),
    numericSecret:
      !!parent.map || /^(?:password|passwd|passcode|pin|otp|code|api_key|token|secret)$/i.test(key),
  }
}
function flag(value: unknown) {
  if (typeof value !== 'string' || !/^-{1,2}[\w-]+$/.test(value)) return false
  return (
    ['-H', '-u', '-p'].includes(value) ||
    secretField(value.replace(/^-+/, '')) ||
    connectorSecret.test(value) ||
    /header|auth/i.test(value)
  )
}
function masked(v: unknown, scope: Mask = {}): unknown {
  if (typeof v === 'string')
    return scope.private && v && !reference(v) ? placeholder : maskedText(v, scope.connector)
  if (Array.isArray(v))
    return v.map((item, i) => masked(item, flag(v[i - 1]) ? { ...scope, private: true } : scope))
  if (object(v)) {
    const entries = Object.entries(v).flatMap(([key, item]) => {
      if (maskedText(key) !== key) return []
      return [[key, masked(item, child(key, scope))]]
    })
    return Object.fromEntries(entries)
  }
  if (scope.private && typeof v === 'number' && scope.numericSecret) return placeholder
  return v
}
export function exportConfig(raw: Row) {
  checkConfig(raw)
  const output = JSON.stringify(masked(raw), null, 2) + '\n'
  if (Buffer.byteLength(output) > backupBytes) {
    const compact = JSON.stringify(masked(raw))
    if (Buffer.byteLength(compact) > backupBytes) throw Error('The exported settings exceed 2 MB.')
    return compact
  }
  return output
}
function containsSecret(v: unknown, scope: Mask): boolean {
  return (
    !isDeepStrictEqual(masked(v, scope), v) ||
    (typeof v === 'string' && (omitted(v) || (!!scope.private && !!v)))
  )
}
const routing = [
  'provider',
  'base_url',
  'url',
  'endpoint',
  'host',
  'api_base',
  'command',
  'transport',
  'address',
  'proxy',
  'executable',
  'proxy_url',
  'api_mode',
  'args',
  'cwd',
]
const destination = (row: Row) => routing.map((k) => row[k] ?? '')
const privateLocation = (key: string) =>
  /^(?:auth|api_key|token|password|bearer|credential|headers?|env|secret|credentials|environment|extra_headers|query_params|auth_headers|cookies|oauth)$/i.test(
    key,
  )
function hasRoutingKey(row: Row) {
  return routing.some((k) => own(row, k) && row[k] != null && row[k] !== '')
}
function routeConflict(current: Row, file: Row, scope: Mask) {
  if (
    !routing.some(
      (k) =>
        own(file, k) &&
        !isDeepStrictEqual(masked(current[k] ?? '', child(k, scope)), file[k] ?? '') &&
        !(typeof file[k] === 'string' && omitted(file[k])),
    )
  )
    return false
  return Object.entries(current).some(
    ([k, v]) =>
      v != null &&
      v !== '' &&
      ((privateLocation(k) &&
        (object(v) ? Object.keys(v).length > 0 : typeof v !== 'boolean' && (!Array.isArray(v) || v.length > 0))) ||
        (object(v) &&
          Object.keys(v).length > 0 &&
          (mapName.test(k) ||
            (privateName(k, !!scope.connector) && !/(?:^max_|_tokens?$|^token_limit$|^context_|^max_tokens)/i.test(k)))) ||
        ((!object(v) || k === 'env' || !hasRoutingKey(v)) && containsSecret(v, child(k, scope)))),
  )
}
const sameItem = (item: Row, other: Row) => {
  if (typeof item.name === 'string' && item.name) return other.name === item.name
  if (typeof item.id === 'string' && item.id) return other.id === item.id
  if (['model', 'provider', 'base_url', 'endpoint'].some((k) => item[k] || other[k]))
    return item.model === other.model && isDeepStrictEqual(destination(item), destination(other))
  return false
}
const privateMap = (k: string) =>
  privateName(k, false) && !/(?:^max_|_tokens?$|^token_limit$|^context_|^max_tokens)/i.test(k)
function summary(value: unknown) {
  if (value === undefined) return 'Unset'
  if (value === null) return 'Default'
  if (Array.isArray(value))
    return !value.length
      ? 'None'
      : value.every((v) => typeof v === 'string')
        ? value.join(', ').slice(0, 240)
        : value.length + ' ' + (value.length === 1 ? 'entry' : 'entries')
  if (object(value)) return 'Custom settings'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  return (
    String(value)
      .replace(/[\u0000-\u001f]/g, ' ')
      .slice(0, 96) || 'Empty'
  )
}
const protectedArea =
  /^(?:mcp_servers|tools?|toolsets|platform_toolsets|plugins|hooks|gateway|terminal|shell|approvals?|security|privacy|checkpoints?|browser|network|webhooks?|sandbox|allowlists?|permissions|custom_providers)(?:\.|$)/i
const protectedField =
  /(?:^|\.)(?:command|args|hooks?|script|shell|allowlist|allowed_users|yolo|full_access|enable_all|api_mode|base_url|endpoint|tools|url|host|proxy|provider|address)(?:\.|$)/i
const nonSettings = new Set([
  'bots',
  'accounts',
  'profiles',
  'chats',
  'sessions',
  'history',
  'login',
  'device_authorizations',
  'transcripts',
  'session_cookies',
  'ui_meta',
  'secrets',
  'auth_state',
])
// All raw values stay in the main process. An imported field cannot replace a
// secret or redirect a stored credential. Lists are replaced by Hermes, so pair
// their records by identity, never by a different row's old position.
export function planConfig(current: Row, source: Row, mode: 'import' | 'defaults', defaults: Row = {}) {
  checkConfig(current)
  checkConfig(source)
  const input = masked(source) as Row
  if (
    mode === 'import' &&
    !Object.keys(input).some((k) => !nonSettings.has(k) && (own(current, k) || own(defaults, k)))
  )
    throw Error(invalid)
  let skipped = 0
  const changes: BackupChange[] = []
  const sensitive = new Set<string>(),
    removeTools = new Set<string>()
  const replace = (field: string, before: unknown, after: unknown, scope: Mask) => {
    const a = summary(masked(before, scope)),
      b = summary(masked(after, scope))
    changes.push({ field, before: a, after: a === b ? b + ' · Changed' : b })
    if (protectedArea.test(field) || protectedField.test(field)) sensitive.add(field.split('.')[0])
    if (/(?:^|\.)(?:toolsets?|enabled_toolsets|allowed_tools|tools)$/.test(field) && Array.isArray(before)) {
      for (const name of before)
        if (typeof name === 'string' && (!Array.isArray(after) || !after.includes(name)))
          removeTools.add(maskedText(name).slice(0, 96))
    }
  }
  const skip = (value: unknown) => {
    skipped++
    return value
  }
  function keep(before: unknown, after: unknown, scope: Mask, path: string, inList = false): unknown {
    if (isDeepStrictEqual(before, after)) return before
    if (
      typeof after === 'string' &&
      (omitted(after) || scope.private || (reference(after) && privateMap(path.split('.').at(-1)!)))
    )
      return skip(before)
    if (scope.private && (scope.numericSecret || (typeof after !== 'number' && typeof after !== 'boolean')))
      return skip(before)
    if (before != null && typeof before === 'string' && containsSecret(before, scope)) return skip(before)
    if (Array.isArray(after)) {
      const base = Array.isArray(before) ? before : []
      if (before != null && !Array.isArray(before) && containsSecret(before, scope)) return skip(before)
      if (after.length > 2500 || base.length > 2500) return skip(before)
      const matched = new Set<number>()
      const next: unknown[] = []
      for (const [i, item] of after.entries()) {
        const n = object(item)
          ? base.findIndex((v, j) => !matched.has(j) && object(v) && sameItem(item, v))
          : i
        if (n >= 0 && n < base.length) matched.add(n)
        if (
          typeof item === 'string' &&
          omitted(item) &&
          (!isDeepStrictEqual(after, masked(base, scope)) || n >= base.length)
        )
          return skip(before)
        const value = keep(base[n], item, scope, path, true)
        if (value === undefined) return skip(before)
        next.push(value)
      }
      if (base.some((v, i) => !matched.has(i) && containsSecret(v, scope))) return skip(before)
      if (!inList && !isDeepStrictEqual(before, next)) replace(path, before, next, scope)
      return next
    }
    if (object(after)) {
      const base = record(before)
      if (before != null && !object(before) && containsSecret(before, scope)) return skip(before)
      if (path && routeConflict(base, after, scope)) return skip(before)
      const next: Row = inList ? { ...base } : {}
      for (const [key, item] of Object.entries(after)) {
        if (!path && (nonSettings.has(key) || (!own(current, key) && !own(defaults, key)))) {
          skipped++
          continue
        }
        const field = path ? path + '.' + key : key
        const value = keep(base[key], item, child(key, scope), field, inList)
        if (
          value !== undefined &&
          (inList || (!isDeepStrictEqual(base[key], value) && (!object(value) || Object.keys(value).length)))
        )
          next[key] = value
      }
      return next
    }
    if (containsSecret(before, scope)) return skip(before)
    if (!inList) replace(path, before, after, scope)
    return after
  }
  const config = keep(current, input, {}, '') as Row
  if (!changes.length) return { config: {}, changes, removeTools: [], sensitive: [], skipped, mode }
  return { config, changes, removeTools: [...removeTools], sensitive: [...sensitive], skipped, mode }
}
export function configApplied(current: unknown, patch: unknown): boolean {
  return object(patch)
    ? object(current) && Object.entries(patch).every(([k, v]) => configApplied(current[k], v))
    : isDeepStrictEqual(current, patch)
}
