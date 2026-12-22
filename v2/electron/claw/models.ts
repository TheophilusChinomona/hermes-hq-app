import { record, string } from '../../src/shared/identity'
import { validModelId } from '../../src/shared/providerMenus'
import type { ModelOptionProvider, ModelOptionsResult } from '../../vendor/hermes/gateway-contract.generated'

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const label = (value: unknown) => string(value).trim()
const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0)

export function modelPair(raw: unknown, hint?: unknown) {
  let model = label(record(raw).primary) || label(raw)
  let provider = label(hint)
  const slash = model.indexOf('/')
  if (!provider && slash > 0) provider = model.slice(0, slash)
  if (provider && model.startsWith(provider + '/')) model = model.slice(provider.length + 1)
  if ((provider && !/^[a-zA-Z0-9_.:-]{1,128}$/.test(provider)) || !validModelId(provider, model))
    return { model: '', provider: '' }
  return { model, provider }
}

const effortIDs = new Set([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'adaptive',
  'persistent',
])
export const effort = (value: unknown) => (value === 'off' ? 'none' : string(value).toLowerCase())
export function catalog(data: unknown, selected: { provider?: string; model?: string }): ModelOptionsResult {
  const providers = new Map<string, ModelOptionProvider>()
  for (const value of list(record(data).models ?? data)) {
    const row = record(value)
    const pair = modelPair(row.id, row.provider)
    const slug = pair.provider || 'openclaw'
    const model = pair.model
    if (!model) continue
    if (!providers.has(slug))
      providers.set(slug, {
        slug,
        name: slug,
        models: [],
        capabilities: Object.create(null),
        unavailable_models: [],
      })
    const group = providers.get(slug)!
    if (group.models!.includes(model)) continue
    group.models!.push(model)
    if (row.available === false || row.manualSelectionAllowed === false) group.unavailable_models!.push(model)
    const levels = list(row.thinkingLevels ?? row.thinkingOptions)
      .map((v) => effort(record(v).id ?? v))
      .filter((id) => effortIDs.has(id))
    group.capabilities![model] = {
      fast: false,
      reasoning: row.reasoning !== false && levels.length > 0,
      reasoning_efforts: levels,
      can_disable_reasoning: levels.includes('none'),
      context_window: count(row.contextWindow) || undefined,
    }
  }
  return { model: selected.model, provider: selected.provider, providers: [...providers.values()] }
}

// Agent defaults and session overrides must resolve the same catalog IDs.
export function modelSelection(
  { providers }: ModelOptionsResult,
  model: string,
  provider: string,
  level?: string,
) {
  const group = providers.find((item) => item.slug === provider)
  if (!group?.models?.includes(model) || group.unavailable_models?.includes(model))
    throw Error('Choose an available OpenClaw model.')
  if (level && (!effortIDs.has(level) || !group.capabilities?.[model]?.reasoning_efforts?.includes(level)))
    throw Error('Choose an available reasoning effort.')
  return {
    model: provider === 'openclaw' ? model : provider + '/' + model,
    ...(level ? { thinkingLevel: level === 'none' ? 'off' : level } : {}),
  }
}
