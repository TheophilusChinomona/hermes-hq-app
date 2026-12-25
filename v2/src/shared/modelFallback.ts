import { modelBadgeName } from './header-model'
import { uiText } from './localization'

// Reads the gateway's "Model fallback: … ; using …" lines the way the iPhone app does,
// so both apps explain a failed model, and its fix, with the same words.
export type FallbackCategory = 'auth' | 'billing' | 'notFound' | 'rateLimit' | 'busy' | 'timeout' | 'other'
export type ModelFallback = {
  primary: string
  fallback: string
  reason?: string
  primaryProvider?: string
  fallbackProvider?: string
  raw: string
  retryAfter?: number
  /** The line names providers instead of models. */
  provider?: boolean
}
export type FallbackView = {
  kind: 'card' | 'pill'
  title: string
  subtitle?: string
  heading: string
  kicker: string
  route: string
  explanation: string
  primaryName: string
  fallbackName: string
  category: FallbackCategory
  /** Another account on the same provider would help. */
  backup: boolean
  command?: string
  envVar?: string
  invalidToken: boolean
  hint?: string
  /** What Copy Details and Technical Details show. */
  technical: string
}

/** Fills each %@ in order. Values are never read as patterns or labels. */
export const fill = (key: string, ...values: string[]) =>
  uiText(key)
    .split('%@')
    .map((part, i) => part + (values[i] ?? ''))
    .join('')

const trimmed = (value = '') => value.replace(/^[.,;]+|[.,;]+$/g, '')
const seconds = (text: string) => {
  const found = /Primary retry eligible in\s*~?(\d{1,7})\s*s\b/.exec(text)
  return found ? Number(found[1]) : undefined
}

export function parseFallback(text: string): ModelFallback | undefined {
  const raw = text.trim()
  const start = raw.search(/model fallback:/i)
  const using = start < 0 ? -1 : raw.toLowerCase().indexOf('; using ', start)
  if (using > 0) {
    const left = raw.slice(start, using),
      right = raw.slice(using + 8).trim()
    const lead = /^Model fallback:\s*(\S+)\s+via\s+(\S+)\s+/i.exec(left)
    const tail = /^(\S+)(?:\s+via\s+(\S+?))?(?:\.(?:\s|$)|\s*$)/.exec(right)
    if (lead && tail && trimmed(tail[1])) {
      const rest = left.slice(lead[0].length),
        open = rest.indexOf('(')
      const reason =
        open < 0
          ? ''
          : rest
              .slice(open + 1)
              .trim()
              .replace(/\)$/, '')
              .trim()
      return {
        primary: lead[1],
        primaryProvider: lead[2],
        fallback: trimmed(tail[1]),
        fallbackProvider: trimmed(tail[2]) || undefined,
        reason: reason || undefined,
        raw,
        retryAfter: seconds(right),
      }
    }
  }
  const row =
    /Provider fallback:\s*(\S+)\s+(?:unavailable|could not respond|failed)(?:\s+\(([\s\S]*)\))?;\s*using\s+(\S+?)(?:\s+for this response|\.(?:\s|$)|\s|$)/.exec(
      raw,
    )
  if (row && trimmed(row[3]))
    return {
      primary: row[1],
      fallback: trimmed(row[3]),
      reason: row[2]?.trim() || undefined,
      raw,
      retryAfter: seconds(raw),
      provider: true,
    }
}

/** "Back to …" when the usual model answers again. */
export function restoredTitle(text: string) {
  const at = text.indexOf('Primary model restored:')
  if (at < 0) return
  const id = trimmed(
    text
      .slice(at + 23)
      .trim()
      .split(/\s+/, 1)[0],
  )
  return id ? fill('Back to %@', readable(id, false, '', id)) : uiText('Back to your usual model')
}

const words: [FallbackCategory, string[]][] = [
  ['auth', ['auth', '401', '403', 'login', 'oauth', 'api key', 'credential', 'unauthorized', 'setup-token']],
  ['billing', ['billing', 'quota', 'credit', 'insufficient', '402', 'payment']],
  ['notFound', ['not found', '404', 'unknown model', 'does not exist', 'invalid model', 'unsupported']],
  ['rateLimit', ['rate', '429', 'too many requests', 'limit']],
  ['busy', ['overload', 'busy', '529', '503', 'capacity']],
  ['timeout', ['timeout', 'timed out', 'server error', '500', '502', '504', 'connection']],
]
export function fallbackCategory(reason = ''): FallbackCategory {
  const lower = reason.toLowerCase()
  return words.find(([, list]) => list.some((word) => lower.includes(word)))?.[0] ?? 'other'
}

// Control, bidirectional and invisible characters could disguise what a command does.
const disguised = /[\x00-\x1f\x7f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/
export function fallbackCommands(reason = '') {
  const found = [...reason.matchAll(/`([^`]*)`/g)]
    .map((match) => match[1].trim())
    .filter((text) => text && !/(?:\.\.\.|…)$/.test(text) && !disguised.test(text))
  return [...new Set(found)]
}
export const fallbackVariables = (reason = '') => [
  ...new Set(
    [...reason.matchAll(/\b[A-Z][A-Z0-9_]{4,}\b/g)]
      .map((match) => match[0])
      .filter((name) => name.includes('_')),
  ),
]

const signIn = ['login', 'logout', 'status']
const allowed: Record<string, Record<string, true | string[]>> = {
  hermes: {
    login: true,
    logout: true,
    setup: true,
    status: true,
    doctor: true,
    model: true,
    auth: [...signIn, 'refresh', 'add', 'list', 'select', 'switch', 'check'],
    config: ['show', 'check', 'validate', 'doctor'],
    gateway: ['status', 'restart'],
  },
  claude: { login: true, 'setup-token': true, auth: signIn },
  codex: { login: true, logout: true, auth: signIn },
  gemini: { auth: ['login', 'status'] },
  gcloud: { auth: ['login', 'application-default'] },
  gh: { auth: ['login', 'refresh', 'status'] },
  openclaw: { login: true, status: true, doctor: true, auth: signIn },
}
const flags = new Set([
  '--provider',
  '--profile',
  '--model',
  '--type',
  '--label',
  '--account',
  '--console',
  '--sso',
  '--device-auth',
  '--no-browser',
  '--web',
  '--hostname',
  '--scopes',
  '-p',
  '-m',
])

/**
 * The command if it is a known sign-in, status or setup command with plain arguments. Its text
 * comes from the gateway, so anything else can be copied and read, but never typed into a shell.
 */
export function safeTerminalCommand(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return
  const text = raw.trim()
  if (!text || text.length > 200 || !/^[0-9A-Za-z._\-:/=+@ ]+$/.test(text)) return
  const tokens = text.split(/ +/)
  if (
    tokens.length < 2 ||
    tokens.length > 8 ||
    tokens.some((token) => token.length > 80 || token.includes('..'))
  )
    return
  const [bin, sub, next] = tokens
  const rule = Object.hasOwn(allowed, bin) && Object.hasOwn(allowed[bin], sub) ? allowed[bin][sub] : undefined
  if (!rule || (rule !== true && !rule.includes(next))) return
  let used = rule === true ? 2 : 3
  if (next === 'application-default') {
    if (tokens[3] !== 'login') return
    used = 4
  }
  for (const token of tokens.slice(used))
    if (
      token.startsWith('-')
        ? !flags.has(token.split('=', 1)[0])
        : !/^[0-9A-Za-z]/.test(token) || token.includes('://')
    )
      return
  return tokens.join(' ')
}

// Hermes' own names for the providers people meet most often.
const providers: Record<string, string> = {
  nous: 'Nous Portal',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  'openai-codex': 'ChatGPT or Codex Subscription',
  'openai-api': 'OpenAI API',
  openai: 'OpenAI',
  'xai-oauth': 'xAI Grok OAuth',
  xai: 'xAI',
  gemini: 'Google AI Studio',
  vertex: 'Google Vertex AI',
  deepseek: 'DeepSeek',
  lmstudio: 'LM Studio',
  ollama: 'Ollama',
  'claude-code': 'Claude Code',
  copilot: 'GitHub Copilot',
  bedrock: 'AWS Bedrock',
  zai: 'Z.AI / GLM',
  minimax: 'MiniMax',
  custom: 'Custom endpoint',
}
function readable(id: string, provider: boolean, placeholder: string, unnamed: string) {
  const bare = id.replace(/\[[^\]]*\]$/, '')
  if (placeholder && bare.toLowerCase() === placeholder) return unnamed
  if (provider && !bare.includes('/')) return providers[bare.toLowerCase()] ?? bare
  return modelBadgeName(bare) || bare
}

const kickers: Record<FallbackCategory, string> = {
  auth: 'Sign-in required',
  billing: 'Billing or quota limit',
  notFound: 'Model unavailable',
  rateLimit: 'Rate limited',
  busy: 'Provider busy',
  timeout: 'Timed out',
  other: 'Model fallback',
}
const subtitles: Partial<Record<FallbackCategory, string>> = {
  auth: '%@ needs sign-in · Click to fix',
  billing: '%@ hit a billing limit · Click for details',
  notFound: '%@ isn’t available · Click to fix',
}
const pills: Partial<Record<FallbackCategory, string>> = {
  rateLimit: '%@ rate limited · Using %@',
  busy: '%@ busy · Using %@',
  timeout: '%@ timed out · Using %@',
}

export function fallbackView(value: ModelFallback): FallbackView {
  const { reason = '', retryAfter } = value
  const primary = readable(value.primary, !!value.provider, 'primary', uiText('Your usual model'))
  const active = readable(value.fallback, !!value.provider, 'fallback', uiText('another model'))
  const category = fallbackCategory(reason)
  const lower = reason.toLowerCase()
  const source = (value.primaryProvider ?? '').toLowerCase()
  const invalidToken =
    category === 'auth' &&
    lower.includes('invalid bearer token') &&
    (source.startsWith('claude-subscription') || source === 'claude-code')
  const commands = fallbackCommands(reason),
    variables = fallbackVariables(reason)
  const actionable =
    category === 'auth' ||
    category === 'billing' ||
    category === 'notFound' ||
    (category === 'other' && !!commands.length)
  const command = commands[0] ?? (invalidToken ? 'claude auth login' : undefined)
  const envVar = variables[0] ?? (invalidToken ? 'CLAUDE_CODE_OAUTH_TOKEN' : undefined)
  const status = /\bHTTP\s+(\d{3})\b/.exec(reason)?.[1]
  return {
    kind: actionable ? 'card' : 'pill',
    title: actionable
      ? fill('Switched to %@', active)
      : fill(pills[category] ?? '%@ unavailable · Using %@', primary, active),
    subtitle: actionable
      ? fill(subtitles[category] ?? '%@ couldn’t respond · Click to fix', primary)
      : undefined,
    heading: fill('Switched to %@', active),
    kicker: uiText(kickers[category]) + (status ? ' · HTTP ' + status : ''),
    route: retryAfter ? fill('Retry in ~%@s', String(retryAfter)) : uiText('Active for turn'),
    explanation: explain(primary, active, category, lower, invalidToken, retryAfter),
    primaryName: primary,
    fallbackName: active,
    category,
    // These providers can't hold a second account.
    backup:
      (category === 'rateLimit' || category === 'billing') &&
      !!source &&
      !['copilot', 'copilot-acp', 'moa'].includes(source),
    command,
    envVar,
    invalidToken,
    hint: hint(command, commands[1], variables[0], envVar, lower, invalidToken),
    technical: [
      'Primary: ' + value.primary + (value.primaryProvider ? ' (' + value.primaryProvider + ')' : ''),
      'Fallback: ' + value.fallback + (value.fallbackProvider ? ' (' + value.fallbackProvider + ')' : ''),
      value.raw,
    ].join('\n'),
  }
}

function explain(
  primary: string,
  active: string,
  category: FallbackCategory,
  reason: string,
  invalidToken: boolean,
  retry?: number,
) {
  switch (category) {
    case 'auth':
      if (invalidToken)
        return fill(
          'Claude Code’s saved token was rejected by Anthropic, so %@ answered this message instead.',
          active,
        )
      if (reason.includes('claude code') && reason.includes('login'))
        return fill(
          'Claude Code doesn’t have an active login in Hermes’s environment, so %@ answered this message instead.',
          active,
        )
      return fill(
        '%@ couldn’t authenticate with its provider, so %@ answered this message instead.',
        primary,
        active,
      )
    case 'billing':
      return fill('%@ hit a billing or quota limit, so %@ answered this message instead.', primary, active)
    case 'notFound':
      return fill(
        '%@ wasn’t found on its configured provider, so %@ answered this message instead.',
        primary,
        active,
      )
    case 'rateLimit':
      return retry
        ? fill(
            '%@ hit a rate limit, so %@ answered for now. Hermes can retry %@ in about %@ seconds.',
            primary,
            active,
            primary,
            String(retry),
          )
        : fill('%@ hit a rate limit, so %@ answered this message for now.', primary, active)
    case 'busy':
      return retry
        ? fill(
            '%@ is temporarily busy, so %@ answered for now. Hermes can retry %@ in about %@ seconds.',
            primary,
            active,
            primary,
            String(retry),
          )
        : fill('%@ is temporarily overloaded, so %@ answered this message for now.', primary, active)
    case 'timeout':
      return fill('%@ didn’t respond in time, so %@ answered this message instead.', primary, active)
    case 'other':
      return fill('%@ couldn’t respond, so %@ answered this message instead.', primary, active)
  }
}

function hint(
  command: string | undefined,
  second: string | undefined,
  named: string | undefined,
  envVar: string | undefined,
  reason: string,
  invalidToken: boolean,
) {
  if (invalidToken)
    return uiText(
      'If CLAUDE_CODE_OAUTH_TOKEN is set to a bad or expired value (such as a one-time login code), remove it so Hermes uses your “claude auth login” session.',
    )
  if (second && named) return fill('Or instead, run “%@” and set %@ in Hermes’s environment.', second, named)
  if (named === 'CLAUDE_CODE_OAUTH_TOKEN')
    return uiText(
      'Alternative (don’t do both): paste a long-lived sk-ant-… token from “claude setup-token” into CLAUDE_CODE_OAUTH_TOKEN. Leave it unset if you use “claude auth login”.',
    )
  if (named && reason.includes('setup-to'))
    return fill('Or instead, set %@ (from “claude setup-token”) in Hermes’s environment.', named)
  if (named && command) return fill('Or instead, set %@ in Hermes’s environment.', named)
  if (second) return fill('Or run “%@” on the computer running Hermes.', second)
  if (envVar) return fill('Set %@ in Hermes’s environment.', envVar)
}
