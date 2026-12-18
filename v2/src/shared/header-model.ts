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
  ['codex', 'openai'],
  ['chatgpt', 'openai'],
  ['gemini', 'google'],
  ['vertex', 'google'],
  ['solstice', 'google'],
  ['grok', 'xai'],
  ['github-copilot', 'copilot'],
  ['alibaba', 'qwen'],
  ['dashscope', 'qwen'],
  ['moonshot', 'kimi'],
  ['aws-bedrock', 'bedrock'],
  ['ai-gateway', 'vercel'],
  ['hugging-face', 'huggingface'],
  ['lm-studio', 'lmstudio'],
  ['zhipu', 'zai'],
  ['glm', 'zai'],
  ['kilo-code', 'kilocode'],
])
export function providerMark(provider: string, id = '') {
  const slug = provider.toLowerCase().replaceAll('_', '-')
  const key = (slug || id.split('/').at(-1)!.toLowerCase()).split('-')[0]
  if (!slug && /^(gpt|o[134])$/.test(key)) return 'openai'
  if (!slug && /^qwen/.test(key)) return 'qwen'
  return aliases.get(slug) ?? aliases.get(key) ?? key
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
