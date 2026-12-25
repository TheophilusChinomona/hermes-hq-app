import { createHmac, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { endpointHostAllowed, unencryptedEndpoint } from '../src/shared/providerPresets'
import type { GatewayHttp } from './gatewayHttp'

const root = '/api/providers/custom-endpoints'
const secret = randomBytes(32)
const changed = 'The endpoint or default changed. Reload the list and review it again.'
const unconfirmed = 'Could not verify the endpoint change. Reload the list before trying again.'
type Owner = (profile: string) => string | undefined
type Service = { profile: string }
type Routing = { id: string; canonical_model?: string; reasoning_effort?: string }
export type Discovery = { url: string; models: string[]; details: Routing[] }
export type EndpointDraft = {
  id: string
  name: string
  url: string
  model: string
  mode: string
  discover: boolean
  context?: number
}
export type Endpoint = EndpointDraft & {
  legacyAddress?: string
  keySet: boolean
  canClearKey: boolean
  current: boolean
  isDefault: boolean
  source: string
  revision: string
}
type Edit = Service & {
  endpoint: EndpointDraft
  before?: Endpoint
  key?: string
  removeKey?: boolean
  routing?: Routing
  /** The person accepted that this address isn't encrypted. */
  cleartext?: boolean
  test: boolean
}
type Change = Service & { before: Endpoint; action: 'activate' | 'delete' }

const safe = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 512 && !/[\x00-\x1f\x7f]/.test(v) && maskSecrets(v) === v

function address(raw: string, displayOnly = false) {
  let url: URL
  try {
    if (!safe(raw) || !/^https?:\/\//i.test(raw.trim()) || /[?#\\]/.test(raw)) throw Error()
    url = new URL(raw)
  } catch {
    throw Error('Enter a full endpoint URL without credentials or query parameters.')
  }
  if (
    (!displayOnly && !endpointHostAllowed(url)) ||
    url.username ||
    url.password
  )
    throw Error('Use HTTPS for a public address. HTTP works only on a private or home network.')
  return url.href.replace(/\/+$/, '')
}

function routing(value: unknown, model: string): Routing | undefined {
  const { id, canonical_model, reasoning_effort } = record(value)
  if (!model || id !== model || !safe(id)) return
  const row: Routing = { id }
  if (safe(canonical_model) && canonical_model) row.canonical_model = canonical_model
  if (safe(reasoning_effort) && reasoning_effort) row.reasoning_effort = reasoning_effort
  return row.canonical_model || row.reasoning_effort ? row : undefined
}

function connection(http: GatewayHttp, profile: string, owner?: Owner) {
  const identity = owner?.(profile)
  const check = () => {
    if (owner && (!identity || owner(profile) !== identity)) throw Error(changed)
  }
  const request: GatewayHttp = async (q) => {
    check()
    const result = await http({ ...q, profile, includeDefaultProfile: true })
    check()
    return result
  }
  const list = async (): Promise<Endpoint[]> => {
    const result = await request({ profile, path: root })
    if (!Array.isArray(result.endpoints) || result.endpoints.length > 2000)
      throw Error('This gateway does not list custom endpoints.')
    const active = record(result.current)
    const ids = new Set<string>()
    const rows = result.endpoints.map((input) => {
      const row = record(input)
      const id = string(row.id)
      if (!safe(id) || !id || id.trim() !== id || ids.has(id.toLowerCase()))
        throw Error('The gateway returned an ambiguous endpoint list.')
      ids.add(id.toLowerCase())
      const name = string(row.name) || id
      const model = string(row.model)
      const mode = string(row.api_mode)
      const source = string(row.source) || 'providers'
      const current = row.is_current === true
      let legacyAddress: string | undefined
      let url = ''
      try {
        url = address(string(row.base_url))
      } catch {
        try { legacyAddress = address(string(row.base_url), true) } catch { /* unsafe URL */ }
      }
      // Neither the API key preview nor a local profile path may enter the renderer.
      // Include the current default so a later confirmation cannot replace a newer selection.
      const revision = createHmac('sha256', secret)
        .update(
          JSON.stringify([
            identity,
            profile,
            active,
            Object.keys(row)
              .sort()
              .map((k) => [k, row[k]]),
          ]),
        )
        .digest('hex')
      return {
        id,
        name: safe(name) ? name : id,
        model: safe(model) ? model : '',
        mode: safe(mode) ? mode : '',
        url: safe(name) && safe(model) && safe(mode) ? url : '',
        legacyAddress,
        discover: row.discover_models !== false,
        context:
          typeof row.context_length === 'number' &&
          Number.isSafeInteger(row.context_length) &&
          row.context_length > 0
            ? row.context_length
            : undefined,
        keySet: row.has_api_key === true,
        canClearKey: !current || row.can_clear_current_key === true,
        current,
        isDefault: current && (!active.model || active.model === model),
        source: safe(source) ? source : 'unknown',
        revision,
      }
    })
    if (rows.filter((row) => row.current).length > 1)
      throw Error('The gateway returned more than one default endpoint.')
    return rows
  }
  return { request, list }
}

export function endpoints(http: GatewayHttp, { profile }: Service, owner?: Owner) {
  return connection(http, profile, owner).list()
}

/** `legacy`: a public http address another app saved. It can be moved or removed here, never used. */
function match(all: Endpoint[], before: Endpoint, legacy = false) {
  const row = all.find((e) => e.id === before.id)
  if (!row || !isDeepStrictEqual(row, before)) throw Error(changed)
  if (!(row.url || (legacy && row.legacyAddress)) || !['providers', 'custom_providers'].includes(row.source))
    throw Error('Choose a saved provider endpoint.')
  return row
}

// Settings can be open in the main window and its detached editor at once.
const writes = new WeakMap<GatewayHttp, Set<string>>()
async function update<T>(http: GatewayHttp, profile: string, action: () => Promise<T>) {
  const pending = writes.get(http) ?? new Set<string>()
  if (pending.has(profile)) throw Error('Wait for the current endpoint change to finish.')
  writes.set(http, pending)
  pending.add(profile)
  try {
    return await action()
  } finally {
    pending.delete(profile)
  }
}

export function changeEndpoint(http: GatewayHttp, q: Change, owner?: Owner) {
  const { profile, before, action } = q
  const { request, list } = connection(http, profile, owner)
  return update(http, profile, async () => {
    const row = match(await list(), before, action === 'delete')
    if (!['activate', 'delete'].includes(action) || !/^[@a-zA-Z0-9_][@a-zA-Z0-9._:-]{0,199}$/.test(row.id))
      throw Error('Choose a saved provider endpoint.')
    if (action === 'activate' && (row.isDefault || !row.model)) throw Error(changed)
    const path = root + '/' + encodeURIComponent(row.id)
    const result = await request(
      action === 'activate'
        ? { profile, path: path + '/activate', method: 'POST' }
        : { profile, path, method: 'DELETE' },
    )
    if (result.ok !== true) throw Error(unconfirmed)
    const saved = (await list()).find((e) => e.id === row.id)
    if (
      action === 'activate'
        ? !saved?.isDefault || saved.model !== row.model || saved.url !== row.url
        : !!saved
    )
      throw Error(unconfirmed)
  })
}

export async function editEndpoint(http: GatewayHttp, q: Edit, owner?: Owner) {
  const { profile, endpoint: e, key, before, test, removeKey } = q
  const url = address(e.url)
  if (
    typeof test !== 'boolean' ||
    !['', 'chat_completions', 'codex_responses', 'anthropic_messages'].includes(e.mode) ||
    typeof e.discover !== 'boolean' ||
    (e.context !== undefined && (!Number.isSafeInteger(e.context) || e.context < 1)) ||
    ![e.name, e.model, e.id].every(safe) ||
    (removeKey !== undefined && typeof removeKey !== 'boolean') ||
    (removeKey && (!before?.keySet || key || test))
  )
    throw Error('Check the endpoint settings.')
  if (
    key !== undefined &&
    (typeof key !== 'string' || key.length > 16000 || /[\x00-\x1f]/.test(key) || (key && !key.trim()))
  )
    throw Error('Enter a valid credential.')
  // Nothing goes to a new address over plain http until the person has seen the warning.
  if (unencryptedEndpoint(url) && before?.url !== url && q.cleartext !== true)
    throw Error('Review the unencrypted address before continuing.')
  const { request, list } = connection(http, profile, owner)
  const name = e.name.trim()
  const model = e.model.trim()
  const detail = !test && routing(q.routing, model)
  if (q.routing && !detail) throw Error('Discover the available models again.')
  const body = {
    name,
    id: e.id,
    base_url: url,
    model,
    api_mode: e.mode,
    discover_models: e.discover,
    context_length: e.context ?? (before?.context ? null : undefined),
    // Hermes distinguishes an omitted key (keep) from an explicit empty string (clear).
    api_key: removeKey ? '' : key ? key.trim() : undefined,
    // Old gateways leave the default model's key in place even after the row looks empty.
    clear_current_key: removeKey ? before?.current : undefined,
    model_details: detail ? [detail] : undefined,
  }
  if (test) {
    // A changed address is checked as a new endpoint, so the gateway can't pair it with the saved key.
    const same = !!e.id && (await list()).some((row) => row.id === e.id && row.url === url)
    const result = await request({ profile, path: root + '/validate', method: 'POST', body: same ? body : { ...body, id: '' } })
    if (result.ok !== true) throw Error('No models discovered. Check the URL, access and API key.')
    const models = Array.isArray(result.models)
      ? result.models.filter((m): m is string => safe(m) && !!m).slice(0, 1000)
      : []
    const resolved = result.resolved_base_url ? address(string(result.resolved_base_url)) : url
    if (new URL(resolved).origin !== new URL(url).origin || (same && resolved !== url))
      throw Error('Discovery returned another address. Review it as a new endpoint.')
    const details = (Array.isArray(result.model_details) ? result.model_details.slice(0, 1000) : [])
      .flatMap((v) => {
        const id = string(record(v).id)
        const row = models.includes(id) && routing(v, id)
        return row ? [row] : []
      })
    return { models, url: resolved, details } satisfies Discovery
  }
  if (!name || !model) throw Error('Enter a name and model.')
  return update(http, profile, async () => {
    const all = await list()
    if (
      !!e.id !== !!before ||
      (before && before.id !== e.id) ||
      all.some((row) => row.id !== e.id && row.name.toLowerCase() === name.toLowerCase())
    )
      throw Error(changed)
    if (before) {
      const row = match(all, before, true)
      if (removeKey && !row.canClearKey) throw Error('Choose another default before removing this key.')
      // An omitted key keeps the saved one. It belongs to the old address and never follows to a new one.
      if (url !== row.url && row.keySet && !key?.trim() && !removeKey)
        throw Error('Enter the key again for the new address, or remove the saved key.')
    } else {
      const slug = name
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^[-_]+|[-_]+$/g, '')
        .toLowerCase()
      if (!slug || all.some((row) => [slug, name.toLowerCase()].includes(row.id.toLowerCase())))
        throw Error('Choose a unique endpoint name.')
    }
    const result = await request({ profile, path: root, method: 'POST', body })
    if (result.ok !== true) throw Error(unconfirmed)
    const id = string(result.id) || e.id
    const saved = (await list()).find((row) => (id ? row.id === id : row.name === name))
    if (
      !saved ||
      (e.id && saved.id !== e.id) ||
      saved.url !== url ||
      saved.name !== name ||
      saved.model !== model ||
      saved.keySet !== (removeKey ? false : !!(key || before?.keySet)) ||
      (removeKey && saved.current !== before?.current) ||
      saved.discover !== e.discover ||
      saved.mode !== e.mode ||
      saved.context !== e.context
    )
      throw Error(unconfirmed)
    return undefined
  })
}
