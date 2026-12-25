import type { ModelCapabilities, ModelOptionProvider } from '../../vendor/hermes/gateway-contract.generated'

const contextVariant = '-900k'

/** Capabilities for one picked model. A long-context pick the row does not
 * describe answers for Persistent reasoning through its base model. */
export function capabilitiesFor(
  row: Pick<ModelOptionProvider, 'capabilities'> | undefined,
  model: string | undefined,
): ModelCapabilities | undefined {
  const id = (model ?? '').trim()
  if (!id || !row?.capabilities) return
  const own = row.capabilities[id]
  if (own || !id.toLowerCase().endsWith(contextVariant)) return own
  return row.capabilities[id.slice(0, -contextVariant.length)]?.persistent_reasoning === true
    ? { fast: false, reasoning: true, persistent_reasoning: true }
    : undefined
}

/** Only Hermes can say a model has this level. Never infer it from a name. */
export const offersPersistent = (capabilities?: Partial<ModelCapabilities>) =>
  capabilities?.persistent_reasoning === true

/** `list` without Persistent, unless this model has it or the level is already saved. */
export const listedEfforts = (
  list: readonly string[],
  capabilities?: Partial<ModelCapabilities>,
  saved?: string,
) => list.filter((id) => id && (id !== 'persistent' || offersPersistent(capabilities) || saved === id))

export const levels = [
  ['', 'Default', 'Profile default'],
  ['none', 'Off', 'Off'],
  ['minimal', 'Min', 'Minimal'],
  ['low', 'Low', 'Low'],
  ['medium', 'Med', 'Medium'],
  ['high', 'High', 'High'],
  ['xhigh', 'X-high', 'Extra high'],
  ['max', 'Max', 'Maximum'],
  ['ultra', 'Ultra', 'Ultra'],
  ['adaptive', 'Auto', 'Adaptive'],
  ['persistent', 'Persist', 'Persistent'],
]

const standardLevels = new Set(['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

export function effortLabel(value?: string) {
  return levels.find(([id]) => id === (value || ''))?.[2] ?? value
}

// The catalog can narrow Hermes' list for this model. Always allow returning to the profile.
export function effortOptions(capabilities?: Partial<ModelCapabilities>) {
  const offered = capabilities?.reasoning_efforts
  return levels.filter(([id]) => {
    if (!id) return true
    if (capabilities?.reasoning === false) return false
    if (id === 'none' && capabilities?.can_disable_reasoning != null)
      return capabilities.can_disable_reasoning
    if (id === 'persistent' && offersPersistent(capabilities)) return true
    return offered?.length ? offered.includes(id) : standardLevels.has(id)
  })
}
