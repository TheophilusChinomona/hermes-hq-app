import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import {
  efforts,
  tiers,
  protocols,
  mixtureIssue,
  presetName,
  type BackupModel,
  type DelegateDefaults,
  type Mixtures,
  type RouteMap,
  type Routes,
  type SetupAreas,
  type Slot,
} from '../src/shared/modelSetup'

export type Row = Record<string, unknown>
export function ensure(
  condition: unknown,
  message = 'Check the provider, model and settings before saving.',
): asserts condition {
  if (!condition) throw Error(message)
}
export const clean = (value: unknown, limit = 2000) => maskSecrets(string(value)).slice(0, limit)
export function field(value: unknown, optional = false, limit = 256) {
  ensure(
    typeof value === 'string' &&
      value.length <= limit &&
      !/[\0-\x1f]/.test(value) &&
      maskSecrets(value) === value,
  )
  ensure(optional || !!value.trim())
  return value.trim()
}
export function oneOf<T extends string>(value: T, options: readonly string[]) {
  ensure(typeof value === 'string' && options.includes(value))
  return value
}
export function endpoint(input: unknown) {
  const raw = field(input, true, 2048)
  if (!raw) return ''
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw Error('Enter a complete model endpoint.')
  }
  ensure(
    /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash,
    'Use an HTTP or HTTPS endpoint without credentials, query parameters or fragments.',
  )
  return raw
}
export function list(value: unknown) {
  ensure(Array.isArray(value), 'This Hermes version returned an unreadable model list.')
  return value.map(record)
}
export const pick = (row: Row) => ({
  provider: field(row.provider ?? '', true),
  model: field(row.model ?? '', true, 512),
})
const readSlot = (item: unknown): Slot => {
  const row = record(item)
  return { ...pick(row), enabled: row.enabled !== false, effort: clean(row.reasoning_effort) }
}
const numeric = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : undefined)
function optionalNumber(n?: number) {
  if (n === undefined || n === null) return null
  ensure(numeric(n) != null)
  return n
}
export function helpers(raw: Row): SetupAreas['helpers'] {
  const tasks = list(raw.tasks).map((row) => {
    const task = field(row.task)
    ensure(task !== '__reset__' && task.toLowerCase() === task)
    return {
      ...pick(row),
      task,
      label: clean(row.label),
      plugin: clean(row.plugin),
      hint: clean(row.hint),
      inherit: clean(row.inherit_from),
      endpoint: endpoint(row.base_url ?? ''),
      effort: clean(row.reasoning_effort),
      effective: row.effective ? pick(record(row.effective)) : undefined,
    }
  })
  ensure(new Set(tasks.map((row) => row.task)).size === tasks.length)
  return { main: pick(record(raw.main)), tasks }
}
export function mixtures(raw: Row): Mixtures {
  const all = Object.keys(record(raw.presets)).length ? record(raw.presets) : { default: raw }
  const presets = Object.keys(all)
    .sort()
    .map((name) => {
      const value = record(all[name])
      return {
        name: field(name),
        enabled: value.enabled !== false,
        aggregator: readSlot(value.aggregator),
        references: list(value.reference_models).map(readSlot),
        timeout: numeric(value.reference_timeout),
        referenceTemperature: numeric(value.reference_temperature),
        aggregatorTemperature: numeric(value.aggregator_temperature),
        cadence: clean(value.fanout) || 'user_turn',
        degraded: value.degraded_reference_policy === 'silent' ? ('silent' as const) : ('loud' as const),
      }
    })
  return { presets, default: clean(raw.default_preset) || presets[0].name, active: clean(raw.active_preset) }
}
export function mixturePatch(input: Mixtures, existing: Mixtures) {
  const issue = mixtureIssue(input)
  ensure(!issue, issue)
  const model = (slot: Slot) => ({
    provider: field(slot.provider),
    model: field(slot.model, false, 512),
    ...(slot.effort ? { reasoning_effort: oneOf(slot.effort, efforts) } : {}),
  })
  const presets = Object.fromEntries(
    input.presets.map((p) => {
      ensure(
        existing.presets.some((old) => old.name === p.name) ||
          (presetName(p.name) === p.name && /[a-z0-9\p{L}\p{N}]/iu.test(p.name)),
      )
      ensure(!['__proto__', 'constructor', 'prototype'].includes(p.name) && typeof p.enabled === 'boolean')
      return [
        p.name,
        {
          enabled: p.enabled,
          reference_models: p.references.map((s) => ({ ...model(s), enabled: s.enabled !== false })),
          aggregator: model(p.aggregator),
          fanout: p.cadence,
          degraded_reference_policy: oneOf(p.degraded, ['loud', 'silent']),
          reference_timeout: optionalNumber(p.timeout),
          reference_temperature: optionalNumber(p.referenceTemperature),
          aggregator_temperature: optionalNumber(p.aggregatorTemperature),
        },
      ]
    }),
  )
  return { presets, default_preset: input.default, active_preset: input.active, ...presets[input.default] }
}

function backup(item: unknown, index?: number): BackupModel {
  if (typeof item === 'string') {
    const at = item.indexOf(':')
    ensure(at > 0 && item.slice(at + 1).trim(), 'An existing fallback needs the full Hermes editor.')
    return {
      provider: field(item.slice(0, at)),
      model: field(item.slice(at + 1), false, 512),
      endpoint: '',
      source: index,
    }
  }
  const row = record(item)
  const value = pick(row)
  ensure(value.provider || value.model, 'An existing fallback needs the full Hermes editor.')
  return { ...value, endpoint: endpoint(row.base_url ?? ''), source: index }
}
const backups = (value: unknown) => {
  if (value == null) return
  ensure(Array.isArray(value), 'An existing fallback needs the full Hermes editor.')
  return value.map(backup)
}
export function backupPatch(input: BackupModel[] | undefined, previous: unknown) {
  if (input === undefined) return
  ensure(Array.isArray(input))
  const seen = new Set<string>(),
    linked = new Set<number>()
  return input.map((entry) => {
    const original = entry.source
    let raw: unknown
    if (original !== undefined) {
      ensure(
        Array.isArray(previous) &&
          Number.isInteger(original) &&
          original >= 0 &&
          original < previous.length &&
          !linked.has(original),
      )
      raw = previous[original]
      linked.add(original)
    }
    const provider = field(entry.provider, true),
      model = field(entry.model, true, 512),
      url = endpoint(entry.endpoint)
    ensure(
      (model && (provider || url)) ||
        (raw && backup(raw).model === model && backup(raw).provider === provider),
      'Select a provider and a model for each fallback.',
    )
    const key = JSON.stringify([provider.toLowerCase(), model, url])
    ensure(!seen.has(key), 'Remove duplicate fallback models.')
    seen.add(key)
    const originalRow = record(raw)
    if (raw) {
      const old = backup(raw)
      if (old.model === model && old.provider === provider && old.endpoint === url) return raw
      ensure(
        !originalRow.api_key || (old.provider === provider && old.endpoint === url),
        'Use the provider settings to move a fallback with saved credentials.',
      )
    }
    const result: Row = { ...originalRow, model, provider }
    if (url) result.base_url = url
    else delete result.base_url
    return result
  })
}
export function fallbackSettings(cfg: Row): SetupAreas['fallbacks'] {
  const entries = backups(cfg.fallback_providers) || []
  const legacy =
    typeof cfg.fallback_model === 'string'
      ? cfg.fallback_model.trim()
      : Object.keys(record(cfg.fallback_model)).length
        ? cfg.fallback_model
        : undefined
  return { entries, legacy: legacy ? backup(legacy, entries.length) : undefined }
}
export function delegation(cfg: Row): DelegateDefaults {
  const row = record(cfg.delegation)
  const value = (key: string, fallback: number) => numeric(row[key]) ?? fallback
  return {
    ...pick(row),
    endpoint: endpoint(row.base_url ?? ''),
    effort: clean(row.reasoning_effort),
    protocol: clean(row.api_mode),
    fallbacks: backups(row.fallback_providers),
    limits: {
      max_iterations: numeric(row.max_iterations) ?? null,
      max_concurrent_children: value('max_concurrent_children', 10),
      max_spawn_depth: value('max_spawn_depth', 1),
      child_timeout_seconds: value('child_timeout_seconds', 0),
      max_summary_chars: value('max_summary_chars', 24000),
      compression_threshold_tokens: value('compression_threshold_tokens', 0),
      inherit_mcp_toolsets: row.inherit_mcp_toolsets !== false,
      independent_completions: row.independent_completions === true,
    },
  }
}
export function delegationPatch(next: DelegateDefaults, cfg: Row) {
  const previous = delegation(cfg)
  const raw = record(cfg.delegation),
    patch: Row = {}
  const value = pick(record(next))
  const base = endpoint(next.endpoint)
  if (value.model !== previous.model || value.provider !== previous.provider || base !== previous.endpoint) {
    ensure(
      !raw.api_key || (previous.endpoint === base && previous.provider === value.provider),
      'Clear the saved subagent key in provider settings before changing the endpoint.',
    )
    ensure(!value.provider || !!value.model, 'Choose a subagent model or follow the parent.')
    Object.assign(patch, value, { base_url: base })
  }
  if (next.effort !== previous.effort) patch.reasoning_effort = oneOf(next.effort, efforts)
  if (next.protocol !== previous.protocol) patch.api_mode = oneOf(next.protocol, protocols)
  const limits = next.limits
  for (const key of Object.keys(previous.limits) as (keyof typeof limits)[]) {
    const current = previous.limits[key],
      value = limits[key]
    if (value === current) continue
    if (typeof current === 'boolean') ensure(typeof value === 'boolean')
    else if (!(key === 'max_iterations' && value === null)) {
      ensure(
        typeof value === 'number' &&
          Number.isSafeInteger(value) &&
          value >= (['max_iterations', 'max_spawn_depth', 'max_concurrent_children'].includes(key) ? 1 : 0),
        'Enter a valid subagent limit.',
      )
    }
    patch[key] = value
  }
  if (JSON.stringify(next.fallbacks) !== JSON.stringify(previous.fallbacks))
    patch.fallback_providers = backupPatch(next.fallbacks, raw.fallback_providers) ?? null
  return { delegation: patch }
}

const strings = (input: unknown) =>
  Array.isArray(input) ? input.map((s) => clean(s, 256)).filter(Boolean) : []
export function routes(raw: Row, presets?: Row): Routes {
  const model = record(raw.model_map),
    team = record(raw.profile_routes)
  const backends = list(raw.backends).map((row) => ({
    name: field(row.name),
    label: clean(row.label),
    summary: clean(row.description),
    available: row.available !== false,
    reason: clean(row.reason),
    keys: strings(row.route_keys),
  }))
  const options = list(model.options ?? []).map((row) => ({
    name: field(row.name),
    original: field(row.name),
    description: field(row.description ?? '', true, 2048),
    ...pick(row),
    endpoint: endpoint(row.base_url ?? ''),
    protocol: clean(row.api_mode),
    effort: clean(row.reasoning_effort),
    speed: clean(row.service_tier),
    daybreak: row.daybreak === true,
    credential: !!row.api_key,
    fallbacks: backups(row.fallback_providers),
    ...(clean(row.instructions, 8000) ? { instructions: clean(row.instructions, 8000) } : {}),
    ...(strings(row.toolsets).length ? { toolsets: strings(row.toolsets) } : {}),
    ...(clean(row.profile) ? { profile: clean(row.profile) } : {}),
  }))
  return {
    backend: field(raw.configured || 'default'),
    blocked: clean(raw.blocked_reason),
    profiles: strings(raw.profiles),
    backends,
    models: { options, default: clean(model.default) },
    team: {
      profiles: list(team.profiles ?? []).map((row) => ({
        name: field(row.name),
        description: field(row.description ?? '', true, 2048),
      })),
      default: clean(team.default),
    },
    presets: presets && { names: strings(presets.names), active: clean(presets.active) },
  }
}
export function primary(names: string[], name: string) {
  ensure(names.length === new Set(names).size, 'Use a different name for every route.')
  ensure(!name || names.includes(name), 'The default route must be in the list.')
  return name || null
}
function routeBrief(row: RouteMap['options'][number], old: Row, patch: Row) {
  const text = row.instructions?.trim() ?? ''
  if (text !== clean(old.instructions, 8000)) {
    ensure(
      text.length <= 8000 && !/[\0-\x08\x0b-\x1f]/.test(text) && maskSecrets(text) === text,
      'Shorten the standing instructions and remove any keys.',
    )
    if (text) patch.instructions = text
    else delete patch.instructions
  }
  const tools = row.toolsets ?? []
  ensure(Array.isArray(tools) && tools.length <= 200, 'Choose tools from the list.')
  if (JSON.stringify(tools) !== JSON.stringify(strings(old.toolsets))) {
    const names = [...new Set(tools.map((name) => field(name)))]
    if (names.length) patch.toolsets = names
    else delete patch.toolsets
  }
}
const credentials = 'Choose a new key or clear the saved one before changing the endpoint or provider.'
export function routesPatch(map: RouteMap, current: Routes, raw: Row) {
  const original = list(record(raw.model_map).options ?? [])
  const byName = new Map(original.map((row) => [row.name, row]))
  const seen = new Set<string>()
  const daybreak = current.backends.find((b) => b.name === 'model_map')?.keys.includes('daybreak')
  const options = map.options.map((row) => {
    const name = field(row.name),
      source = row.original
    ensure(
      !source || (byName.has(source) && !seen.has(source)),
      'This route changed. Reload it and try again.',
    )
    if (source) seen.add(source)
    const old = source ? byName.get(source)! : {}
    const provider = field(row.provider, true),
      url = endpoint(row.endpoint)
    ensure(provider || url, 'Select a provider or enter a model endpoint.')
    // Only the main process sees the server’s original preview and opaque
    // route fields. Never merge attributes sent by a renderer wholesale.
    const patch: Row = {
      ...old,
      name,
      model: field(row.model, false, 512),
      description: field(row.description, false, 2048),
    }
    delete patch.original_name
    if (source && source !== name) patch.original_name = source
    if (old.api_key && !row.key && !row.clearKey) {
      ensure((old.provider ?? '') === provider && (old.base_url ?? '') === url, credentials)
    }
    if (row.clearKey) delete patch.api_key
    if (row.key) {
      ensure(
        !row.clearKey &&
          typeof row.key === 'string' &&
          row.key.trim() &&
          row.key.length <= 8192 &&
          !/[\0\r\n]/.test(row.key),
      )
      patch.api_key = row.key.trim()
    }
    for (const [key, value] of Object.entries({
      provider,
      base_url: url,
      api_mode: oneOf(row.protocol, protocols),
      reasoning_effort: oneOf(row.effort, efforts),
      service_tier: oneOf(row.speed, tiers),
    })) {
      if (value) patch[key] = value
      else delete patch[key]
    }
    if (row.daybreak) {
      ensure(
        daybreak && ['openai-codex', 'codex'].includes(provider.toLowerCase()),
        'Daybreak needs a supported Codex route.',
      )
      patch.daybreak = true
    } else delete patch.daybreak
    if (row.fallbacks === undefined) delete patch.fallback_providers
    else patch.fallback_providers = backupPatch(row.fallbacks, old.fallback_providers)
    // A profile route ignores both fields. Leave whatever it already stores.
    if (!old.profile) routeBrief(row, old, patch)
    return patch
  })
  return {
    options,
    default: primary(
      options.map((o) => String(o.name)),
      map.default,
    ),
  }
}
