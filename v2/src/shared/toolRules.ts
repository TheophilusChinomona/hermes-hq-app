export type RuleVerb = 'allow' | 'ask' | 'deny'
export type ToolRule = {
  key: string
  verb?: RuleVerb
  /** Hermes blocks every tool while one of its rules cannot be read. */
  problem?: 'verb' | 'rule'
}
export type SafetySettings = { proactive?: boolean; sharedAlways?: boolean; privateUsage?: boolean; recall?: 'shared' | 'sender' }
export type SafetyView = {
  revision: string
  /** Absent when this gateway does not enforce tool rules. */
  rules?: ToolRule[]
  /** The saved rules are not a list of rules at all. */
  unreadable?: boolean
  settings: SafetySettings
}
export type SafetyRequest = { profile: string } & (
  | { action: 'read' }
  | { action: 'rule'; revision: string; key: string; verb: RuleVerb; add?: boolean }
  | { action: 'setting'; revision: string } & (
    | { name: 'proactive' | 'sharedAlways' | 'privateUsage'; value: boolean }
    | { name: 'recall'; value: 'shared' | 'sender' }
  )
)

export const isVerb = (value: unknown): value is RuleVerb => value === 'allow' || value === 'ask' || value === 'deny'
export function ruleVerb(value: unknown): RuleVerb | undefined {
  const verb = typeof value === 'string' ? value.trim().toLowerCase() : value
  return isVerb(verb) ? verb : undefined
}
/** The same grammar Hermes uses: a tool name or pattern, or `tool(argument=pattern)`. */
export function validRule(key: string) {
  const text = key.trim()
  if (!text) return false
  if (!/[()]/.test(text)) return true
  const targeted = /^([^()=]+)\([\p{L}_][\p{L}\p{N}_]*=.*\)$/u.exec(text)
  return !!targeted?.[1].trim()
}
/** What a new rule may contain. Stricter than Hermes, so a typo is caught before it can block every tool. */
export function composeRule(tool: string, argument = '', value = '') {
  const name = tool.trim(), arg = argument.trim(), match = value.trim()
  if (!/^[^\s()=]{1,200}$/.test(name)) throw Error('Enter a tool name or pattern, such as send_message or mcp_mail_*.')
  if (!arg && !match) return name
  if (!/^[A-Za-z_]\w{0,99}$/.test(arg)) throw Error('Enter the argument’s name, such as target.')
  if (!match || match.length > 300 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(match)) throw Error('Enter the value to match, such as telegram:*.')
  return name + '(' + arg + '=' + match + ')'
}
export const sameRule = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
