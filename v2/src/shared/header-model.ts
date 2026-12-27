import type { Bot, Thread } from './types'

const casing = new Map([
  ['gpt', 'GPT'],
  ['oss', 'OSS'],
  ['deepseek', 'DeepSeek'],
  ['glm', 'GLM'],
  ['minimax', 'MiniMax'],
  ['mimo', 'MiMo'],
])
const tier = /^(pro|max|mini|nano|air|lite|plus|ultra|codex|\d+(?:\.\d+)?b)$/i
const modifier =
  /^(preview|instruct|latest|beta|experimental|thinking|fast|abliterated|distill|gguf|fp\d+|\d{4,8})$/i

// Keep the name people choose in the header. The full ID remains available on hover.
export function modelBadgeName(id: string) {
  const base = id
    .split('/')
    .at(-1)!
    .replace(/^ft:([^:]+):.*$/, '$1')
    .replace(/(?:\[\d+[mk]\]|@\d{8}|:\w+)$/i, '')
    .replace(/-\d{4}-?\d\d-?\d\d\b/, '')
    .replace(/^(?:[a-z]+\.)?anthropic\./i, '')
    .replace(/^claude-(?:v)?(\d+)-(\d+)-(opus|sonnet|haiku)/i, '$3-$1.$2')
    .replace(/^claude-(opus|sonnet|haiku)-(\d+)-(\d{1,2})\b/i, '$1-$2.$3')
    .replace(/^claude-/i, '')
  const tokens = base.split(/[\s_–—-]+/).filter(Boolean)
  const words = tokens
    .filter((word) => !modifier.test(word))
    .map((word) => casing.get(word.toLowerCase()) ?? word.replace(/^\w|(?<=\d)b$/gi, (c) => c.toUpperCase()))
  if (!words.length) return base
  const [family, version, line = ''] = words
  if (/^(GPT|Gemini)$/.test(family) && /^\d+(\.\d+)?$/.test(version)) {
    if (family === 'Gemini' && /^(Pro|Flash|Lite|Ultra|Nano)$/.test(line)) {
      return [line, words[3] === 'Lite' && 'Lite', version].filter(Boolean).join(' ')
    }
    if (
      /^[a-z]{3,}$/i.test(line) &&
      !tier.test(line) &&
      !/^(Vision|Audio|Search|Chat|Realtime|Oss)$/i.test(line)
    )
      words.splice(0, 3, line, version)
  }
  const derivative = words.findIndex((word) => /^(Nemotron|Hermes|Dolphin|WizardLM)$/i.test(word))
  if (derivative > 0) words.splice(0, derivative)
  const three = words.slice(0, 3).join(' ')
  return tier.test(words[2]) && three.length <= 14 ? three : words.slice(0, 2).join(' ')
}

// Prefer the actual serving provider (for example, OpenRouter serving Claude).
const aliases = new Map([
  ['claude', 'anthropic'],
  ['claude-code', 'anthropic'],
  ['claude-subscription', 'anthropic'],
  ['codex', 'openai'],
  ['chatgpt', 'openai'],
  ['openai-api', 'openai'],
  ['openai-codex', 'openai'],
  ['gemini', 'google'],
  ['vertex', 'google'],
  ['vertex-ai', 'google'],
  ['solstice', 'google'],
  ['google-ai-studio', 'google'],
  ['grok', 'xai'],
  ['x-ai', 'xai'],
  ['github-copilot', 'copilot'],
  ['copilot-acp', 'copilot'],
  ['alibaba', 'qwen'],
  ['dashscope', 'qwen'],
  ['qwen-oauth', 'qwen'],
  ['moonshot', 'kimi'],
  ['moonshotai', 'kimi'],
  ['kimi-coding', 'kimi'],
  ['kimi-coding-cn', 'kimi'],
  ['aws-bedrock', 'bedrock'],
  ['azure-foundry', 'azure'],
  ['azure-openai', 'azure'],
  ['ai-gateway', 'vercel'],
  ['vercel-ai-gateway', 'vercel'],
  ['hugging-face', 'huggingface'],
  ['lm-studio', 'lmstudio'],
  ['zhipu', 'zai'],
  ['z-ai', 'zai'],
  ['glm', 'zai'],
  ['deepseek-ai', 'deepseek'],
  ['minimax-oauth', 'minimax'],
  ['minimax-cn', 'minimax'],
  ['fireworks-ai', 'fireworks'],
  ['nvidia-nim', 'nvidia'],
  ['novita-ai', 'novita'],
  ['tencent-tokenhub', 'tencent'],
  ['tencent-tokenplan', 'tencent'],
  ['opencode-zen', 'opencode'],
  ['opencode-go', 'opencode'],
  ['kilo-code', 'kilocode'],
  ['mistralai', 'mistral'],
  ['mistral-ai', 'mistral'],
  ['meta-ai', 'meta'],
  ['meta-models', 'meta'],
  ['meta-llama', 'meta'],
  ['llama', 'meta'],
])

// Must match the SVGs in v2/assets/providers so unknown/custom slugs can be
// told apart from real brands without bundling the assets into shared code.
const brands = new Set([
  'anthropic', 'arcee', 'azure', 'bedrock', 'copilot', 'deepseek', 'fireworks',
  'gmi', 'google', 'huggingface', 'kilocode', 'kimi', 'lmstudio', 'meta',
  'minimax', 'mistral', 'nous', 'novita', 'nvidia', 'ollama', 'openai',
  'opencode', 'openrouter', 'qwen', 'stepfun', 'tencent', 'vercel', 'xai', 'zai',
])

function brandOf(value: string) {
  const slug = value.trim().toLowerCase().replaceAll('_', '-')
  if (!slug) return ''
  const key = slug.split('-')[0]
  return aliases.get(slug) ?? aliases.get(key) ?? key
}

// Official mobile ProviderBrand.resolve fallback for custom endpoints: use
// the vendor segment of a slash-separated model id, then familiar model names.
function modelBrand(id: string) {
  const value = id.trim().toLowerCase()
  if (!value) return ''
  const segments = value.split('/').filter(Boolean)
  if (segments.length > 1) {
    const vendor = brandOf(segments.at(-2)!)
    if (brands.has(vendor)) return vendor
  }
  if (/claude|opus|sonnet|haiku/.test(value)) return 'anthropic'
  if (/gpt|codex|(?:^|[\/_.-])o[134](?:$|[_.-])/.test(value)) return 'openai'
  if (/gemini|gemma|palm/.test(value)) return 'google'
  if (/grok/.test(value)) return 'xai'
  if (/deepseek/.test(value)) return 'deepseek'
  if (/glm|zhipu|chatglm/.test(value)) return 'zai'
  if (/qwen|qwq|tongyi/.test(value)) return 'qwen'
  if (/kimi|moonshot/.test(value)) return 'kimi'
  if (/minimax/.test(value)) return 'minimax'
  if (/mistral|mixtral|codestral|devstral|magistral|voxtral|ministral|pixtral/.test(value)) return 'mistral'
  if (/llama|muse|glimmer/.test(value)) return 'meta'
  if (/hermes|nous/.test(value)) return 'nous'
  if (/nemotron|nvidia/.test(value)) return 'nvidia'
  if (/hunyuan|tencent/.test(value)) return 'tencent'
  if (/stepfun|step[-_]\d/.test(value)) return 'stepfun'
  if (/arcee/.test(value)) return 'arcee'
  return ''
}

export function providerMark(provider: string, id = '') {
  const slug = provider.toLowerCase().replaceAll('_', '-')
  const key = (slug || id.split('/').at(-1)!.toLowerCase()).split('-')[0]
  // A provider HQ knows keeps its mark, as on iPhone. A private or local gateway's
  // name means nothing outside it, so the model's maker is shown instead.
  const known = slug ? brandOf(slug) : ''
  if (brands.has(known)) return known
  const maker = modelBrand(id)
  if (maker) return maker
  if (slug) return known
  if (/^(gpt|o[134])$/.test(key)) return 'openai'
  if (/^qwen/.test(key)) return 'qwen'
  return aliases.get(key) ?? key
}

export function headerModel(
  bot: Pick<Bot, 'members' | 'model' | 'provider'>,
  t: Pick<Thread, 'modelOverride' | 'model' | 'provider'>,
) {
  if (bot.members) return
  const raw = t.modelOverride?.model || t.model || bot.model
  const id = typeof raw === 'string' ? raw.trim() : ''
  // Only show model IDs here. A misconfigured custom endpoint can include auth or query data.
  if (!id || id.length > 256 || /[?#=\\\n\r]|:\/\/|^\/|\b(?:sk-|api[_-]?key|bearer\s|ghp_|AIza)/i.test(id))
    return
  const provider = t.modelOverride?.provider || t.provider || bot.provider
  const brand = providerMark(typeof provider === 'string' ? provider.trim() : '', id)
  const name = modelBadgeName(id)
  if (name) return { id, brand, name }
}
