import type { EnvironmentField } from './agent'
import { isPrivateCleartextHost } from './privateHost'

// The services HQ for iPhone offers when adding a provider (ProviderPresets). A preset fills in the name and
// address. When Hermes knows the service already, the row opens Hermes's own key instead of a second entry.
export type ProviderPreset = {
  id: string
  name: string
  url: string
  detail: string
  /** `local`: a model server on the computer Hermes runs on, so 127.0.0.1 is that computer. */
  place: 'online' | 'local'
  key?: string
}
export const providerPresets: ProviderPreset[] = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1',
    detail: 'Hundreds of models with one key',
    place: 'online',
    key: 'OPENROUTER_API_KEY',
  },
  {
    id: 'together',
    name: 'Together AI',
    url: 'https://api.together.xyz/v1',
    detail: 'Open models, hosted',
    place: 'online',
  },
  {
    id: 'groq',
    name: 'Groq',
    url: 'https://api.groq.com/openai/v1',
    detail: 'Very fast open models',
    place: 'online',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    url: 'https://api.deepseek.com/v1',
    detail: 'DeepSeek’s own models',
    place: 'online',
    key: 'DEEPSEEK_API_KEY',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    url: 'https://api.fireworks.ai/inference/v1',
    detail: 'Open models, hosted',
    place: 'online',
    key: 'FIREWORKS_API_KEY',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    url: 'https://api.mistral.ai/v1',
    detail: 'Mistral’s own models',
    place: 'online',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    url: 'http://127.0.0.1:11434/v1',
    detail: 'Models you run with Ollama',
    place: 'local',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    url: 'http://127.0.0.1:1234/v1',
    detail: 'Models you run with LM Studio',
    place: 'local',
  },
]

/** An http address others on its network could read. Loopback stays on the computer Hermes runs on. */
export function unencryptedEndpoint(address: string) {
  const url = URL.parse(address.trim())
  if (url?.protocol !== 'http:') return false
  return !/^127\./.test(url.hostname) && !['localhost', '[::1]'].includes(url.hostname)
}
/**
 * Plain http only for the gateway computer's own network. A public address needs https. A name without a dot,
 * like a computer's own name at home, has no public address either.
 */
export function endpointHostAllowed(url: URL) {
  return (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' &&
      (isPrivateCleartextHost(url.hostname) || /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname)))
  )
}

const wake = /wake_?word|hey hermes|porcupine|picovoice/i
export const providerKeys = (fields: EnvironmentField[]) =>
  fields.filter((f) => f.category === 'provider' && ![f.key, f.description].some((text) => wake.test(text)))

/** Hermes's own key a preset opens, or undefined to fill in a new endpoint. */
export function presetKey(preset: ProviderPreset, fields: EnvironmentField[]) {
  return preset.key ? providerKeys(fields).find((f) => f.key === preset.key) : undefined
}
export function presetAdded(preset: ProviderPreset, fields: EnvironmentField[], saved: { url: string }[]) {
  const key = presetKey(preset, fields)
  if (key) return key.present
  const target = new URL(preset.url)
  return saved.some((row) => {
    const url = URL.parse(row.url)
    // Local servers share a computer, so their ports tell them apart.
    return url?.hostname === target.hostname && (preset.place === 'online' || url.port === target.port)
  })
}

// Name, detail and place in the list for each family of keys, by prefix.
const families: [string, string, string?][] = [
  ['NOUS_', 'Nous Portal', 'Hosted Hermes and Nous-trained models'],
  ['FIREWORKS_', 'Fireworks AI'],
  ['OPENROUTER_', 'OpenRouter'],
  ['ANTHROPIC_', 'Anthropic', 'Claude API access (Sonnet, Opus, Haiku)'],
  ['XAI_', 'xAI', 'Grok models'],
  ['GOOGLE_', 'Gemini', 'Google AI Studio, Gemini, and Solstice'],
  ['GEMINI_', 'Gemini'],
  ['SOLSTICE_', 'Gemini'],
  ['DEEPSEEK_', 'DeepSeek'],
  ['DASHSCOPE_', 'DashScope (Qwen)', 'Alibaba Cloud DashScope'],
  ['HERMES_QWEN_', 'DashScope (Qwen)'],
  ['GLM_', 'GLM / Z.AI', 'Zhipu GLM and Z.AI endpoints'],
  ['ZAI_', 'GLM / Z.AI'],
  ['Z_AI_', 'GLM / Z.AI'],
  ['KIMI_', 'Kimi / Moonshot', 'Moonshot Kimi endpoints'],
  ['KIMI_CN_', 'Kimi (China)', 'Moonshot China endpoint'],
  ['MINIMAX_', 'MiniMax', 'MiniMax international endpoints'],
  ['MINIMAX_CN_', 'MiniMax (China)', 'MiniMax mainland China endpoint'],
  ['HF_', 'Hugging Face', 'Inference Providers'],
  ['OPENCODE_ZEN_', 'OpenCode Zen', 'Pay-as-you-go coding models'],
  ['OPENCODE_GO_', 'OpenCode Go', 'Subscription for open coding models'],
  ['NVIDIA_', 'NVIDIA NIM', 'build.nvidia.com or your own NIM endpoint'],
  ['OLLAMA_', 'Ollama Cloud', 'Cloud-hosted open models'],
  ['LM_', 'LM Studio', 'Local LM Studio server'],
  ['STEPFUN_', 'StepFun'],
  ['XIAOMI_', 'Xiaomi MiMo'],
  ['ARCEEAI_', 'Arcee AI'],
  ['ARCEE_', 'Arcee AI'],
  ['GMI_', 'GMI Cloud'],
  ['AZURE_FOUNDRY_', 'Azure Foundry'],
  ['AWS_', 'AWS Bedrock', 'AWS profile and region'],
]
const familyOf = (key: string) =>
  families.filter(([prefix]) => key.startsWith(prefix)).sort((a, b) => b[0].length - a[0].length)[0]
/** The key Hermes uses first for a provider, among the secrets saved for it. */
export function primaryKey(keys: EnvironmentField[]) {
  const secrets = keys.filter((f) => f.password && !f.key.endsWith('_URL'))
  return keys.find((f) => f.primary) ?? secrets.find((f) => f.key.endsWith('_API_KEY')) ?? secrets[0]
}
/** Each provider's variables together. `slug` is what their names say when neither the gateway nor its catalog does. */
export function providerGroups(fields: EnvironmentField[]) {
  const named = (f: EnvironmentField) => f.label || familyOf(f.key)?.[1] || f.key.split('_')[0]
  const list = providerKeys(fields)
  for (const field of fields) if (field.provider && !list.includes(field)) list.push(field)
  const owners = new Map<string, string>()
  for (const field of list)
    if (field.provider && !owners.has(named(field))) owners.set(named(field), field.provider)
  const groups = new Map<string, { name: string; provider?: string; keys: EnvironmentField[] }>()
  for (const field of list) {
    const name = named(field)
    const provider = field.provider ?? owners.get(name)
    const id = provider ?? '\n' + name
    const group = groups.get(id) ?? { name, provider, keys: [] }
    group.keys.push(field)
    groups.set(id, group)
  }
  return [...groups.values()].map((group) => {
    const key = (primaryKey(group.keys) ?? group.keys[0]).key
    return { ...group, slug: (familyOf(key)?.[0].slice(0, -1) ?? key.split('_')[0]).replaceAll('_', '-') }
  })
}
export type BuiltInProvider = { name: string; detail?: string; key: EnvironmentField }
/** Hermes's built-in providers with a key to paste, without those a preset already opens. */
export function builtInProviders(fields: EnvironmentField[]): BuiltInProvider[] {
  const groups = new Map<string, EnvironmentField[]>()
  for (const field of providerKeys(fields)) {
    const name = field.label || familyOf(field.key)?.[1] || 'Other'
    groups.set(name, [...(groups.get(name) ?? []), field])
  }
  const presets = new Set(providerPresets.map((p) => p.key))
  const rank = (name: string) => {
    const at = families.findIndex(([, known]) => known === name)
    return at < 0 ? families.length : at
  }
  return [...groups]
    .flatMap(([name, keys]) => {
      if (keys.some((f) => presets.has(f.key))) return []
      keys.sort((a, b) => (a.key < b.key ? -1 : 1))
      // AWS signs in with a profile and a region, so there is no key to paste.
      const key = primaryKey(keys)
      return key
        ? [{ name, detail: families.find(([, known, detail]) => known === name && detail)?.[2], key }]
        : []
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || (a.name < b.name ? -1 : 1))
}
