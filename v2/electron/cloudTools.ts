import { record } from '../src/shared/identity'
import { knownSizes } from '../src/shared/cloudPrices'
import {
  cloudLabels,
  type CloudForm,
  type CloudAction,
  type CloudField,
  type CloudAgent,
} from '../src/shared/cloud'

type Row = Record<string, unknown>
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export function label(...values: unknown[]) {
  for (const v of values)
    if (typeof v === 'string' && v.trim() && v.length <= 512 && !/[\x00-\x1f\x7f]/.test(v)) return v.trim()
}
function strings(input: unknown) {
  return array(input).flatMap((v) => label(v) ?? [])
}
export function cloudAddress(input: unknown) {
  const raw = label(input)
  const url = raw && URL.parse(raw)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port ||
    !/^[\w-]+(?:\.[\w-]+)*\.nousresearch\.com$/i.test(url.hostname)
  )
    return
  return url.href.replace(/\/+$/, '')
}
export function desktopStatus(data: Record<string, unknown>) {
  const state = label(data.webapp_state)
  const problem = state === 'starting' ? 'Hermes Desktop is starting. Try again in a moment.'
    : state === 'down' ? 'Hermes Desktop is offline on this agent.'
    : state === 'not_available' ? 'Hermes Desktop is not enabled on this agent.' : undefined
  return { problem, address: cloudAddress(data.webapp_url) }
}
export function teamStatus(data: unknown) {
  const root = record(data)
  for (const value of [root.teamGateway, root.team_gateway, root.data, root.status, root]) {
    const v = record(value)
    const team = [v.enabled, v.isEnabled, v.is_enabled, v.relay, v.relayEnabled, v.relay_enabled, v.on].find(
      (b) => typeof b === 'boolean',
    )
    if (typeof team !== 'boolean') continue
    const platforms = array(
      v.platforms ?? v.linkedPlatforms ?? v.linked_platforms ?? v.links ?? v.accounts ?? v.identities,
    )
      .flatMap((item) => label(record(item).platform, item) ?? [])
      .slice(0, 24)
    return { team, platforms }
  }
}
export function agentsFrom(raw: unknown, depth = 0): CloudAgent[] {
  if (depth > 4) return []
  if (Array.isArray(raw)) return raw.slice(0, 500).flatMap((row) => agentsFrom(row, depth + 1))
  const v = record(raw)
  const id = label(v.id, v.agentId, v.agent_id, v.slug)
  if (!id) {
    for (const key of ['agents', 'items', 'data', 'results', 'instances', 'agent', 'instance', 'result'])
      if (v[key] && typeof v[key] === 'object') return agentsFrom(v[key], depth + 1)
    return []
  }
  const size = record(v.size)
  const team = v.relay ?? v.relayEnabled ?? v.teamGatewayEnabled ?? record(v.features).relay
  const variables =
    v.envKeys ?? v.env_keys ?? v.envNames ?? v.env_names ?? v.envVarNames ?? Object.keys(record(v.env))
  return [
    {
      id,
      name: label(v.name, v.display_name, v.slug) ?? id,
      status: label(v.status, v.state) ?? 'unknown',
      ...((v.isSleeping ?? v.is_sleeping ?? v.sleeping) === true ? { sleeping: true } : {}),
      health: label(v.dashboardGatewayState, v.dashboard_gateway_state, v.gatewayState, v.health),
      address: cloudAddress(v.dashboardUrl ?? v.dashboard_url ?? v.gatewayUrl ?? v.gateway_url ?? v.url),
      size: label(size.key, size.name, v.size, v.tier, v.plan),
      cpu: number(size.cpus ?? size.cpu ?? v.cpus ?? v.vcpus),
      memory: number(size.memoryMb ?? size.memory_mb ?? v.memoryMb),
      disk: number(
        v.diskGb ?? v.disk_gb ?? v.volumeGb ?? v.volume_gb ?? v.diskSizeGb ?? size.diskGb ?? size.disk_gb,
      ),
      diskChoices: array(v.diskOptions ?? v.disk_options ?? v.diskSizes ?? v.offeredDiskGb).flatMap(
        (item) => number(record(item).gb ?? record(item).sizeGb ?? item) ?? [],
      ),
      env: strings(variables)
        .filter((x) => /^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(x))
        .slice(0, 500),
      team: typeof team === 'boolean' ? team : undefined,
      version: label(v.hermesVersion, v.hermes_version, v.imageVersion, v.version),
      model: label(v.model, v.modelName),
      region: label(v.region, record(v.region).name),
      deletes: label(v.scheduledDeletionAt, v.scheduled_deletion_at),
      organization: label(v.organizationName, v.orgName, record(v.organization).name),
    },
  ]
}
export function money(v: unknown) {
  if (typeof v === 'number' && Number.isFinite(v)) return '$' + String(v)
  if (typeof v === 'string' && /^\$?-?\d+(?:\.\d{1,8})?$/.test(v)) return v.startsWith('$') ? v : '$' + v
}
export function estimate(value: unknown) {
  const values: string[] = []
  function collect(item: unknown, path: string, depth: number) {
    if (depth > 4 || values.length > 8) return
    for (const [k, v] of Object.entries(record(item)).slice(0, 64)) {
      const name = path + k.toLowerCase().replace(/[^a-z]/g, '')
      if (typeof v === 'object') {
        collect(v, name, depth + 1)
        continue
      }
      const amount = money(v)
      if (!amount || /id|time|balance|credit|rate|priceperunit|cents/.test(name)) continue
      const period = /month/.test(name)
        ? 'per month'
        : /day|daily/.test(name)
          ? 'per day'
          : /todate|sofar|spent|accrued|incurred/.test(name)
            ? 'to date'
            : undefined
      if (period) values.push(amount + ' ' + period)
    }
  }
  collect(value, '', 0)
  return [...new Set(values)].join(' · ') || undefined
}
type Branch = { key: string; properties: Row; required: string[]; idKey: string }
export function cloudSchema(input: unknown) {
  const schema = record(input)
  const actions = new Map<string, Branch>()
  function read(branch: Row) {
    const properties = { ...record(schema.properties), ...record(branch.properties) }
    const key = ['action', 'operation', 'op', 'command'].find((k) => Object.hasOwn(properties, k))
    if (!key) return
    const property = record(properties[key])
    const names = [...strings(property.enum), ...strings([property.const])]
    const required = [...strings(schema.required), ...strings(branch.required)]
    const idKey =
      ['id', 'agent_id', 'agentId', 'agent', 'name'].find((k) => Object.hasOwn(properties, k)) ?? 'id'
    for (const action of names) actions.set(action, { key, properties, required, idKey })
  }
  read(schema)
  for (const branch of [...array(schema.oneOf), ...array(schema.anyOf)]) read(record(branch))
  return actions
}
export type CloudSchema = ReturnType<typeof cloudSchema>
const safeFields: Record<CloudAction, string[]> = {
  create: [
    'name',
    'size',
    'model',
    'region',
    'disk_gb',
    'diskGb',
    'volume_gb',
    'provider',
    'organization_id',
    'org_id',
    'orgId',
    'organizationId',
    'image',
    'version',
    'description',
    'auto_start',
    'runtime',
    'template',
    'timezone',
    'display_name',
  ],
  start: [],
  stop: [],
  restart: [],
  destroy: [],
  rename: ['name', 'new_name'],
  resize: ['size'],
  grow_disk: ['disk_gb', 'diskGb', 'volume_gb', 'size_gb'],
  update_image: ['version', 'image', 'image_tag'],
  update_env: [],
  set_feature: ['enabled'],
}
/** Portal lists a size's or region's values in its description: "'standard' (default, 2 GB) or 'pro' (4 GB)". */
export function describedChoices(description: string) {
  const choices: string[] = []
  let initial: string | undefined
  for (const [, key, note] of description.matchAll(/'([A-Za-z0-9_-]+)'\s*\(([^)]*)\)/g)) {
    if (choices.includes(key)) continue
    choices.push(key)
    if (/\bdefault\b/i.test(note)) initial ??= key
  }
  if (choices.length < 2) return
  const stated = description.match(/[Dd]efaults? (?:to|is) '?([A-Za-z0-9_-]+)'?/)?.[1]
  return { choices, initial: initial ?? (stated && choices.includes(stated) ? stated : undefined) }
}
export function cloudForms(actions: CloudSchema): CloudForm[] {
  return [...actions].flatMap(([name, branch]) => {
    if (!Object.hasOwn(cloudLabels, name)) return []
    const action = name as CloudAction
    const fields: CloudField[] = []
    const handled = [
      branch.key,
      ...(name === 'create' ? [] : [branch.idKey]),
      ...(name === 'set_feature' ? ['feature_key'] : []),
      ...(name === 'update_env' ? ['env', 'deleted_keys'] : []),
    ]
    for (const key of safeFields[action]) {
      if (!Object.hasOwn(branch.properties, key) || handled.includes(key)) continue
      const spec = record(branch.properties[key])
      const type =
        spec.type === 'boolean'
          ? 'boolean'
          : spec.type === 'integer'
            ? 'integer'
            : spec.type === 'number'
              ? 'number'
              : 'string'
      const choices = array(spec.enum).flatMap((v) => (number(v) != null ? [String(v)] : (label(v) ?? [])))
      const described = !choices.length && type === 'string' && (key === 'size' || key === 'region')
        ? describedChoices(label(spec.description?.toString().replace(/\s+/g, ' ').slice(0, 512)) ?? '') : undefined
      if (described) {
        choices.push(...described.choices)
        // The sizes in the description are examples. Portal also sells ones it leaves out.
        if (key === 'size') choices.push(...knownSizes.filter((size) => !choices.some((known) => known.toLowerCase() === size)))
      }
      const candidate = spec.default ?? described?.initial
      const initial =
        typeof candidate === 'boolean' || number(candidate) != null ? String(candidate) : label(candidate)
      fields.push({
        name: key,
        type,
        choices: choices.length ? choices : undefined,
        initial,
        required:
          branch.required.includes(key) ||
          key === 'name' ||
          key === 'enabled' ||
          name === 'resize' ||
          name === 'grow_disk',
        min: number(spec.minimum),
        max: number(spec.maximum),
        length: number(spec.maxLength),
      })
    }
    if (action === 'create' && !fields.some((f) => f.name === 'name'))
      fields.unshift({ name: 'name', type: 'string', required: true, length: 64 })
    if (action === 'update_env')
      fields.push(
        { name: 'variable', type: 'string', required: true },
        { name: 'operation', type: 'string', required: true, choices: ['Set', 'Remove'], initial: 'Set' },
        { name: 'value', type: 'password', required: false },
      )
    if (action === 'set_feature' && !fields.length)
      fields.push({ name: 'enabled', type: 'boolean', required: true })
    if (['resize', 'grow_disk', 'rename'].includes(action) && fields.length === 0) return []
    if (branch.required.some((k) => !handled.includes(k) && !fields.some((f) => f.name === k))) return []
    return [{ action, fields }]
  })
}
