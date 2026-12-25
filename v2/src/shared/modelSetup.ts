import type { JobModel } from './jobs'
export const efforts = [
  '',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
] as const
export const tiers = ['', 'normal', 'fast', 'ultrafast'] as const
export const protocols = ['', 'chat_completions', 'codex_responses', 'anthropic_messages'] as const
export type Slot = JobModel & { effort: string; enabled: boolean }
export type HelperTask = JobModel & {
  task: string
  label: string
  hint: string
  plugin: string
  inherit: string
  effective?: JobModel
  endpoint: string
  effort: string
}
export type Mixture = {
  name: string
  enabled: boolean
  references: Slot[]
  aggregator: Slot
  cadence: string
  timeout?: number
  referenceTemperature?: number
  aggregatorTemperature?: number
  degraded: 'silent' | 'loud'
}
export type Mixtures = { presets: Mixture[]; default: string; active: string }
export type BackupModel = JobModel & { endpoint: string; source?: number }
export type ModelRoute = JobModel & {
  name: string
  description: string
  endpoint: string
  protocol: string
  effort: string
  speed: string
  original?: string
  credential?: boolean
  key?: string
  clearKey?: boolean
  daybreak: boolean
  fallbacks?: BackupModel[]
  instructions?: string
  toolsets?: string[]
  profile?: string
}
export type TeamRoute = { name: string; description: string }
export type Backend = {
  name: string
  label: string
  available: boolean
  summary: string
  reason: string
  keys: string[]
}
export type RouteMap = { options: ModelRoute[]; default: string }
export type ProfileMap = { profiles: TeamRoute[]; default: string }
export type Routes = {
  backend: string
  blocked: string
  backends: Backend[]
  profiles: string[]
  models: RouteMap
  team: ProfileMap
  presets?: { names: string[]; active: string }
  legacy?: boolean
}
/** Whether Subagents still needs the official plugin that adds Model routes and Profile routes. */
export function needsDelegationPlugin({ legacy, backend, blocked, backends }: Routes) {
  if (legacy) return false
  const modes = ['model_map', 'profile_routes']
  if (modes.includes(backend) && blocked) return true
  return modes.some((name) => !backends.find((row) => row.name === name)?.available)
}
export function delegationPlugin(rows: { name: string; key?: string | null; enabled: boolean }[]) {
  const name = 'advanced-delegation'
  const row = rows.find((plugin) => plugin.name === name || plugin.key === name)
  if (!row) return { kind: 'missing' as const }
  return row.enabled ? { kind: 'waiting' as const } : { kind: 'off' as const, key: row.key || row.name }
}
export type DelegationLimits = {
  max_iterations: number | null
  max_concurrent_children: number
  max_spawn_depth: number
  child_timeout_seconds: number
  max_summary_chars: number
  compression_threshold_tokens: number
  inherit_mcp_toolsets: boolean
  independent_completions: boolean
}
export type DelegateDefaults = JobModel & {
  endpoint: string
  effort: string
  protocol: string
  fallbacks?: BackupModel[]
  limits: DelegationLimits
}
export type SetupAreas = {
  helpers: { tasks: HelperTask[]; main: JobModel }
  mixture: Mixtures
  routing: Routes
  delegation: DelegateDefaults
  fallbacks: { entries: BackupModel[]; legacy?: BackupModel }
}
export type SetupArea = keyof SetupAreas
export const modelAreas = {
  helpers: 'Helper models',
  mixture: 'Mixture of Agents',
  fallbacks: 'Fallback model chain',
  delegation: 'Subagent defaults',
  routing: 'Subagent routing',
} as const satisfies Record<SetupArea, string>
export const isSetupArea = (value?: string): value is SetupArea => !!value && Object.hasOwn(modelAreas, value)
export type ModelEdit =
  | {
      area: 'helpers'
      task: string
      choice: JobModel
      endpoint: string
      effort: string
      confirmation?: string
    }
  | { area: 'mixture'; mixture: Mixtures }
  | ({ area: 'routing' } & (
      | { part: 'backend'; backend: string }
      | { part: 'models'; map: RouteMap }
      | { part: 'team'; map: ProfileMap }
      | {
          part: 'presets'
          operation: 'save' | 'use' | 'rename' | 'delete'
          name: string
          newName?: string
          overwrite?: boolean
        }
    ))
  | { area: 'delegation'; settings: DelegateDefaults }
  | { area: 'fallbacks'; entries: BackupModel[]; reconcile?: boolean }
export type ModelSetupRequest = { profile: string } & (
  { action: 'load'; area: SetupArea } | { action: 'save'; expected: string; edit: ModelEdit }
)
export type ModelSetupResult<A extends SetupArea = SetupArea> = {
  revision: string
  area: A
  data: SetupAreas[A]
  confirmation?: string
  warning?: string
}

export function presetName(name: string) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\-]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
}
export const emptyModel: JobModel = { provider: '', model: '' }
export const emptySlot: Slot = { ...emptyModel, effort: '', enabled: true }
export function emptyMixture(name = 'default'): Mixture {
  return {
    name,
    enabled: true,
    references: [{ ...emptySlot }],
    aggregator: { ...emptySlot },
    cadence: 'user_turn',
    degraded: 'loud',
  }
}
export function validName(name: string) {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name)
}
export function copyPreset(m: Mixtures, typed: string, from?: Mixture) {
  const name = presetName(typed)
  if (!name || !/[a-z0-9\p{L}\p{N}]/iu.test(name) || name === '__proto__')
    throw Error('Give this preset a name.')
  if (m.presets.some((p) => p.name.toLowerCase() === name)) throw Error('Choose a different preset name.')
  const value = from ? { ...structuredClone(from), name } : emptyMixture(name)
  return { ...m, presets: [...m.presets, value], default: m.default || name }
}
export function removePreset(m: Mixtures, name: string) {
  const presets = m.presets.filter((p) => p.name !== name)
  if (!presets.length) throw Error('Keep at least one preset.')
  return {
    ...m,
    presets,
    active: m.active === name ? '' : m.active,
    default: m.default === name ? presets[0].name : m.default,
  }
}
export function mixtureIssue(m: Mixtures) {
  if (!Array.isArray(m?.presets) || !m.presets.length) return 'Keep at least one preset.'
  const names = new Set<string>()
  for (const p of m.presets) {
    if (!p.name.trim() || names.has(p.name.toLowerCase())) return 'Use a different name for each preset.'
    names.add(p.name.toLowerCase())
    if (!Array.isArray(p.references) || !p.references.length)
      return 'Keep at least one reference model in ' + p.name + '.'
    for (const slot of [p.aggregator, ...p.references]) {
      if (!slot?.model.trim() || !slot.provider.trim())
        return 'Choose all providers and models in ' + p.name + '.'
      if (slot.provider.trim().toLowerCase() === 'moa')
        return 'A preset cannot use Mixture of Agents as one of its models.'
    }
    if (p.timeout != null && (!Number.isFinite(p.timeout) || p.timeout <= 0)) return 'Use a positive timeout.'
    if (!/^(?:per_iteration|user_turn|every_n:(?:[2-9]|\d{2,}))$/.test(p.cadence))
      return 'Choose a frequency of at least two iterations.'
  }
  if (
    !m.presets.some((p) => p.name === m.default) ||
    (m.active && !m.presets.some((p) => p.name === m.active))
  )
    return 'Choose an existing preset.'
  return ''
}
export function moveItem<T>(rows: T[], from: number, to: number) {
  const copy = [...rows]
  if (from >= 0 && to >= 0 && from < rows.length && to < rows.length)
    copy.splice(to, 0, ...copy.splice(from, 1))
  return copy
}
