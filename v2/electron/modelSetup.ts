import { createHash, randomUUID } from 'node:crypto'
import { record } from '../src/shared/identity'
import {
  efforts,
  validName,
  type ModelSetupRequest,
  type ModelSetupResult,
  type SetupArea,
  type SetupAreas,
  type Routes,
  type Mixtures,
} from '../src/shared/modelSetup'
import { validProfile } from './connection'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import {
  backupPatch,
  clean,
  delegation,
  delegationPatch,
  endpoint,
  ensure,
  fallbackSettings,
  field,
  helpers,
  list,
  mixturePatch,
  mixtures,
  oneOf,
  primary,
  routes,
  routesPatch,
  type Row,
} from './modelRecords'

const stale = 'The Bot or its model settings changed. Reload and review the current settings.'
const refused = 'Hermes did not confirm the change. Refresh the settings to check what was saved.'
const presetURL = '/api/plugins/advanced-delegation/presets'
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const canonical = (v: unknown) =>
  JSON.stringify(v, (key, value) =>
    key === 'source'
      ? undefined
      : value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
        : value,
  )
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b)
const missing = (e: unknown) => e instanceof GatewayHttpError && [404, 405, 501].includes(e.status)

export function modelSettings(http: GatewayHttp, owner: (profile: string) => string | undefined) {
  const active = new Set<string>()
  const challenges = new Map<string, { value: string; until: number }>()
  async function run(q: ModelSetupRequest): Promise<ModelSetupResult> {
    const profile = q.profile
    const identity = owner(profile)
    ensure(identity && validProfile(profile) && profile !== 'all', 'Choose a connected Bot.')
    const check = () => ensure(owner(profile) === identity, stale)
    const send = async (path: string, body?: unknown, method: 'POST' | 'PUT' = 'PUT') => {
      check()
      const data = await http({
        path,
        method: body === undefined ? 'GET' : method,
        profile,
        body,
        includeDefaultProfile: true,
        timeout: 60000,
      })
      check()
      return data
    }
    const load = async (area: SetupArea) => {
      let raw: Row, part: unknown
      let data: SetupAreas[SetupArea]
      switch (area) {
        case 'helpers':
          raw = await send('/api/model/auxiliary')
          data = helpers(raw)
          break
        case 'mixture':
          raw = await send('/api/model/moa')
          data = mixtures(raw)
          break
        case 'routing': {
          try {
            raw = await send('/api/delegation/routing')
          } catch (e) {
            if (!missing(e)) throw e
            const cfg = record((await send('/api/config')).delegation)
            raw = {
              ...record(cfg.backends),
              configured: cfg.backend || 'default',
              backends: [{ name: 'default', label: 'Default' }],
              legacy: true,
              blocked_reason:
                cfg.backend && cfg.backend !== 'default'
                  ? 'This gateway cannot edit plugin routes. Restore Default or update Hermes.'
                  : '',
            }
          }
          let presets: Row | undefined
          if (!raw.legacy)
            try {
              presets = await send(presetURL)
            } catch (e) {
              if (!missing(e) && !(e instanceof GatewayHttpError && e.status === 403)) throw e
            }
          data = { ...routes(raw, presets), legacy: raw.legacy === true }
          part = [raw, presets]
          break
        }
        case 'fallbacks':
          raw = await send('/api/config')
          data = fallbackSettings(raw)
          part = [raw.fallback_providers, raw.fallback_model]
          break
        case 'delegation':
          raw = await send('/api/config')
          data = delegation(raw)
          part = raw.delegation
          break
        default:
          throw Error('Choose an available model setting.')
      }
      return { raw, result: { area, data, revision: digest([profile, identity, area, part ?? raw]) } }
    }
    if (q.action === 'load') return (await load(q.area)).result
    ensure(q.action === 'save' && q.edit && Buffer.byteLength(JSON.stringify(q.edit)) < 512 * 1024)
    const edit = q.edit
    const { result, raw } = await load(edit.area)
    ensure(result.revision === q.expected, stale)
    let verify: (data: ModelSetupResult['data']) => boolean
    let reply: Row
    switch (edit.area) {
      case 'helpers': {
        const previous = (result.data as SetupAreas['helpers']).tasks.find((row) => row.task === edit.task)
        ensure(previous && edit.task && edit.task !== '__reset__', stale)
        const task = previous.task,
          provider = field(edit.choice.provider),
          model = field(edit.choice.model, provider === 'main' || provider === 'auto', 512)
        const base_url = endpoint(edit.endpoint)
        ensure(
          base_url || !previous.endpoint || previous.provider !== provider,
          'Hermes keeps an endpoint for this provider. Choose a different provider to remove it.',
        )
        const payload = {
          scope: 'auxiliary',
          task,
          provider,
          model,
          base_url,
          reasoning_effort: oneOf(edit.effort, efforts) || null,
        }
        const value = digest([profile, q.expected, payload])
        if (edit.confirmation) {
          const pending = challenges.get(edit.confirmation)
          challenges.delete(edit.confirmation)
          ensure(
            pending && pending.value === value && pending.until > Date.now(),
            'Review the cost warning again.',
          )
        }
        reply = await send(
          '/api/model/set',
          { ...payload, confirm_expensive_model: !!edit.confirmation },
          'POST',
        )
        if (reply.confirm_required === true) {
          const confirmation = randomUUID()
          challenges.set(confirmation, { value, until: Date.now() + 120000 })
          if (challenges.size > 12) challenges.delete(challenges.keys().next().value!)
          return {
            ...result,
            confirmation,
            warning: clean(reply.confirm_message) || 'This model may cost more. Use it for this helper?',
          }
        }
        verify = (data) => {
          const found = (data as SetupAreas['helpers']).tasks.find((row) => row.task === task)
          return (
            !!found &&
            found.provider === provider &&
            found.model === model &&
            found.endpoint === base_url &&
            found.effort === edit.effort
          )
        }
        break
      }
      case 'mixture': {
        const payload = mixturePatch(edit.mixture, result.data as Mixtures)
        reply = await send('/api/model/moa', payload)
        verify = (data) => equal(data, mixtures(payload))
        break
      }
      case 'fallbacks': {
        const legacy = (result.data as SetupAreas['fallbacks']).legacy
        if (legacy) ensure(edit.reconcile === true, 'Review how to combine the older fallback before saving.')
        ensure(Array.isArray(edit.entries) && (!edit.reconcile || legacy))
        const originals = Array.isArray(raw.fallback_providers) ? [...raw.fallback_providers] : []
        if (legacy) originals.push(raw.fallback_model)
        const config = { fallback_providers: backupPatch(edit.entries, originals) }
        reply = await send('/api/config', {
          config,
          ...(edit.reconcile ? { unset: [['fallback_model']] } : {}),
        })
        verify = (data) => equal(data, fallbackSettings(config))
        break
      }
      case 'delegation': {
        const config = delegationPatch(edit.settings, raw)
        reply = await send('/api/config', { config })
        verify = (data) =>
          equal(data, delegation({ delegation: { ...record(raw.delegation), ...config.delegation } }))
        break
      }
      case 'routing': {
        const state = result.data as Routes
        if (edit.part === 'backend') {
          const name = field(edit.backend)
          ensure(
            name === 'default' || state.backends.some((b) => b.name === name && b.available),
            'This backend is unavailable. Choose Default or enable its plugin.',
          )
          reply = state.legacy
            ? await send('/api/config', { config: { delegation: { backend: name } } })
            : await send('/api/delegation/backend', { backend: name })
          verify = (data) => (data as Routes).backend === name
        } else if (edit.part === 'presets') {
          ensure(!state.legacy && state.presets, 'Enable the Advanced Delegation plugin to manage presets.')
          const action = oneOf(edit.operation, ['save', 'use', 'rename', 'delete'])
          const name = field(edit.name),
            known = state.presets.names.includes(name)
          ensure(validName(name) && (action === 'save' ? !known || edit.overwrite === true : known), stale)
          const next = action === 'rename' ? field(edit.newName) : ''
          if (next)
            ensure(validName(next) && !state.presets.names.includes(next), 'Enter a unique preset name.')
          reply = await send(
            presetURL,
            {
              action,
              name,
              ...(next ? { new_name: next } : {}),
              ...(action === 'save' ? { overwrite: edit.overwrite === true } : {}),
            },
            'POST',
          )
          verify = (data) => {
            const p = (data as Routes).presets
            return (
              !!p &&
              (action === 'use'
                ? p.active === name
                : action === 'rename'
                  ? p.names.includes(next) && !p.names.includes(name)
                  : action === 'delete'
                    ? !p.names.includes(name)
                    : p.names.includes(name))
            )
          }
        } else if (edit.part === 'models') {
          ensure(
            !state.legacy && state.backends.some((b) => b.name === 'model_map'),
            'Enable the Advanced Delegation plugin first.',
          )
          const patch = routesPatch(edit.map, state, raw)
          if (edit.map.options.some((o) => o.daybreak)) {
            const providers = list((await send('/api/model/options')).providers)
            for (const opt of edit.map.options.filter((r) => r.daybreak)) {
              const provider = providers.find((p) => p.slug === opt.provider)
              ensure(
                record(record(provider?.capabilities)[opt.model]).daybreak !== false,
                'This model is unavailable for Daybreak.',
              )
            }
          }
          reply = await send('/api/delegation/backends/model_map', patch)
          const expected = routes({ ...raw, model_map: patch }).models
          verify = (data) => {
            const saved = (data as Routes).models
            // An older gateway can accept the route and drop these two fields.
            const plain = (map: typeof saved) => ({
              ...map,
              options: map.options.map(({ instructions, toolsets, ...rest }) => rest),
            })
            ensure(
              equal(saved, expected) || !equal(plain(saved), plain(expected)),
              'Saved the route without its instructions or tool limit. Update Hermes on this gateway to use them.',
            )
            return equal(saved, expected)
          }
        } else {
          ensure(
            edit.part === 'team' && !state.legacy && state.backends.some((b) => b.name === 'profile_routes'),
          )
          const profiles = edit.map.profiles.map((p) => ({
            name: field(p.name),
            description: field(p.description, true, 2048),
          }))
          ensure(
            profiles.every((p) => state.profiles.includes(p.name)),
            'One of the selected profiles is missing.',
          )
          const patch = {
            profiles,
            default: primary(
              profiles.map((p) => p.name),
              edit.map.default,
            ),
          }
          reply = await send('/api/delegation/backends/profile_routes', patch)
          verify = (data) => equal((data as Routes).team, { profiles, default: patch.default || '' })
        }
        break
      }
      default:
        throw Error('Choose an available model setting.')
    }
    ensure(reply.ok === true && !reply.error, refused)
    let updated: ModelSetupResult
    try {
      updated = (await load(edit.area)).result
    } catch {
      throw Error(refused)
    }
    ensure(verify(updated.data), refused)
    return updated
  }
  return async (request: ModelSetupRequest) => {
    if (request.action === 'load') return run(request)
    ensure(!active.has(request.profile), 'Wait for this Bot’s model update to finish.')
    active.add(request.profile)
    try {
      return await run(request)
    } finally {
      active.delete(request.profile)
    }
  }
}
