import { isDeepStrictEqual } from 'node:util'
import { record, string } from '../../src/shared/identity'
import type { ClawField } from '../../src/shared/clawTools'
import { sensitive, text, validKey, type Data, type Values } from './fields'
import type { Page } from './page'
import { configState } from './configState'

// `active` includes the gateway's own defaults, which its list check also reads.
export type Config = { value: Data; active?: Data; hash: string; valid: boolean; state: ReturnType<typeof configState> }
export async function config(p: Page, timeout?: number): Promise<Config> {
  const data = await p.call('config.get', {}, 'admin', timeout)
  return {
    value: record(data.sourceConfig ?? data.resolved ?? data.config),
    active: record(data.config),
    hash: text(data.hash),
    valid: data.valid !== false,
    state: configState(data),
  }
}
// The gateway asks for the exact path of every list a change removes, at any depth.
export function listPaths(value: unknown, path: string): string[] {
  if (Array.isArray(value)) return [path]
  return Object.entries(record(value))
    .filter(([key]) => validKey(key))
    .flatMap(([key, child]) => listPaths(child, path + '.' + key))
}
export const object = (value: unknown): value is Data =>
  !!value && typeof value === 'object' && !Array.isArray(value)
// The gateway refuses a change that drops list entries unless each list is named.
// It merges lists of entries with IDs, so those only need naming to be replaced.
export function changedLists(current: unknown, next: unknown, merge = true, path = ''): string[] {
  if (Array.isArray(current)) {
    const entries = current.map(record)
    if (!merge || !Array.isArray(next) || !entries.every((entry) => string(entry.id)))
      return isDeepStrictEqual(current, next) ? [] : [path]
    return next.map(record).flatMap((entry) => {
      const saved = entries.find((item) => item.id === entry.id)
      return saved ? changedLists(saved, entry, merge, path + '[]') : []
    })
  }
  if (!object(current)) return []
  const keys = Object.keys(object(next) ? next : current)
  return keys.flatMap((key) =>
    changedLists(current[key], object(next) ? next[key] : null, merge, path ? path + '.' + key : key),
  )
}
// A merge patch leaves missing keys alone. When a form opened with every key,
// a key missing from the answer was deleted there and has to be sent as null.
export function withRemovals(shown: unknown, next: unknown): unknown {
  if (!object(shown) || !object(next)) return next
  const result = { ...next }
  for (const [key, value] of Object.entries(shown))
    if (validKey(key)) result[key] = Object.hasOwn(next, key) ? withRemovals(value, next[key]) : null
  return result
}
// Name what a full edit deletes, because the review only shows the JSON that is left.
export function removedKeys(shown: unknown, next: unknown, path: string): string[] {
  if (object(shown)) {
    if (!object(next)) return Object.keys(shown).length ? [path] : []
    return Object.entries(shown).flatMap(([key, value]) =>
      validKey(key) && value !== null ? removedKeys(value, next[key], path + '.' + key) : [],
    )
  }
  if (!Array.isArray(shown)) return next == null ? [path] : []
  if (!shown.length) return []
  if (!Array.isArray(next)) return [path]
  const id = (entry: unknown) => (object(entry) ? string(entry.id) : '')
  if (shown.every(id))
    return shown.flatMap((entry) => {
      const kept = next.find((other) => id(other) === id(entry))
      return kept ? removedKeys(entry, kept, path + ' › ' + id(entry)) : [path + ' › ' + id(entry)]
    })
  const lost = shown.filter((entry) => !next.some((other) => isDeepStrictEqual(entry, other))).length
  return lost ? [path + ' (' + lost + (lost === 1 ? ' entry)' : ' entries)')] : []
}
export const removedRow = (keys: string[]): [string, string][] =>
  keys.length ? [['Settings to remove', keys.join('\n')]] : []
export async function optionalConfig(p: Page) {
  if (!p.can('config.get', 'admin')) return
  try {
    return await config(p)
  } catch {
    return
  }
}
export async function applyPatch(
  p: Page,
  base: Config,
  values: Data,
  note: string,
  replacePaths: string[] = [],
) {
  if (!base.hash || !base.valid) throw Error('Check the gateway configuration and refresh before saving.')
  replacePaths = [
    ...new Set([
      ...replacePaths,
      ...changedLists(base.value, values),
      ...changedLists(base.active, values),
    ]),
  ]
  if (replacePaths.length > 256) throw Error('Make fewer list edits at once.')
  const current = await config(p)
  if (!current.valid || base.hash !== current.hash)
    throw Error('The gateway configuration changed. Refresh and review the latest settings.')
  const raw = JSON.stringify(values)
  if (raw.length > 1024 * 1024 || !Object.keys(values).length)
    throw Error('Choose a smaller configuration change.')
  const result = await p.call(
    'config.patch',
    { raw, baseHash: base.hash, note, ...(replacePaths.length ? { replacePaths } : {}) },
    'admin',
    35000,
  )
  if (result.valid === false) throw Error('The gateway rejected this configuration.')
  if (result.noop === true || (string(result.hash) && result.hash === base.hash))
    return 'No configuration change was needed.'
  return 'OpenClaw accepted the configuration. A gateway restart may interrupt active sessions.'
}
const sensitiveTopLevel = new Set([
  'desktop',
  'mcp',
  'cloudWorkers',
  'gateway',
  'env',
  'secrets',
  'channels',
  'hooks',
  'update',
  'updates',
  'browser',
  'nodeHost',
  'nodes',
  'security',
  'auth',
  'approvals',
  'execApprovals',
  'sandbox',
  'ssh',
  'proxy',
  'network',
  'tls',
])
const sensitiveSecondLevel = new Set([
  'tools.exec',
  'tools.codeMode',
  'tools.sandbox',
  'tools.elevated',
  'tools.shell',
  'tools.bash',
  'tools.computer',
  'tools.desktop',
  'plugins.load',
  'plugins.install',
  'plugins.allow',
  'plugins.deny',
  'plugins.enabled',
  'plugins.paths',
  'plugins.sources',
  'agents.defaults.sandbox',
  'agents.defaults.exec',
])
const sensitiveSegment =
  /^(?:command|cmd|exec|shell|script|setup|launcher|binary|executable|hooks?|webhook|proxy|endpoint|baseUrl|url|sandbox|elevated)$/i

export function isSensitiveConfigPatch(values: Data): boolean {
  function walk(node: unknown, prefix: string[], depth: number): boolean {
    if (depth > 32) return true
    if (Array.isArray(node)) return node.some((item) => walk(item, prefix, depth + 1))
    if (!object(node)) return false
    for (const [key, child] of Object.entries(node)) {
      const next = [...prefix, key]
      const joined = next.join('.')
      if (
        (next.length === 1 && sensitiveTopLevel.has(key)) ||
        sensitiveSecondLevel.has(joined) ||
        sensitive(key) ||
        sensitiveSegment.test(key)
      )
        return true
      if (walk(child, next, depth + 1)) return true
    }
    return false
  }
  return walk(values, [], 0)
}

export function patch(
  p: Page,
  base: Config | undefined,
  label: string,
  reason: string,
  fields: ClawField[],
  build: (v: Values) => Data,
  paths?: (v: Values) => string[],
  danger = false,
  removes?: (v: Values) => string[],
) {
  if (!base?.valid || !base.hash) return
  return p.edit(
    label,
    'config.patch',
    fields,
    reason + ' A gateway restart may interrupt active sessions.',
    (v) => applyPatch(p, base, build(v), 'HQ Bot · ' + label, paths?.(v)),
    {
      validate: (v) => {
        build(v)
      },
      danger,
      sensitive: (v) => danger || isSensitiveConfigPatch(build(v)),
      summarize: removes && ((v) => removedRow(removes(v))),
    },
  )
}
