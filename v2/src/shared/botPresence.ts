import { uiText } from './localization'
import type { BrowserActivity } from './browserActivity'
import { record, string } from './identity'

/** A bot's standing problem, worked out from its last failed turn. A passing failure says nothing. */
export type Attention =
  'provider_auth_or_access' | 'provider_quota_limit' | 'missing_config' | 'agent_blocked'

const words: Record<Attention, string> = {
  provider_auth_or_access: 'Sign in again for this bot',
  provider_quota_limit: 'Quota or balance exhausted',
  missing_config: 'Provider not set up',
  agent_blocked: 'Bot is blocked — see its last message',
}
const passing =
  /rate.?limit|too many requests|\b429\b|\b5\d\d\b|server error|overloaded|timed?.?out|timeout|temporar/i
const causes: [RegExp, Attention][] = [
  [/no llm provider|no access token|not configured|no api key|missing api key/i, 'missing_config'],
  [
    /\b401\b|\b403\b|unauthorized|forbidden|authentication|invalid.?api.?key|credentials? (are )?(invalid|expired)/i,
    'provider_auth_or_access',
  ],
  [
    /quota|out of funds|insufficient (credits?|funds|balance)|payment required|\b402\b|billing/i,
    'provider_quota_limit',
  ],
  [/\bblocked\b/i, 'agent_blocked'],
]
export const attentionText = (kind: Attention) => uiText(words[kind])

export function attentionReason(message: string, reason = ''): Attention | undefined {
  const named = reason.trim().toLowerCase()
  if (Object.hasOwn(words, named)) return named as Attention
  if (!message || passing.test(message)) return
  return causes.find(([pattern]) => pattern.test(message))?.[1]
}

/** What the end of a turn says about the bot: a problem, all clear, or nothing new. */
export function turnOutcome(type: string, payload: unknown): Attention | 'clear' | undefined {
  if (type !== 'error' && type !== 'message.complete') return
  const p = record(payload)
  if (type === 'error' || p.status === 'error' || p.error)
    return attentionReason(
      string(p.message) || string(p.error) || string(p.text),
      string(record(p.data).reason) || string(p.reason),
    )
  // A turn you stopped had started, so nothing stood in the Bot’s way.
  if (p.partial !== true) return 'clear'
}

/** A row says "Using its computer" this long after the bot's last screen tool. */
export const computerQuiet = 90_000
export const screenTool = (name: string) => name.startsWith('computer_use') || name.startsWith('browser_')

export function browserLine(row: BrowserActivity | undefined): string | undefined {
  if (!row || !(row.active || row.asking || row.control !== 'bot')) return
  if (row.asking && row.control === 'bot') return uiText('Needs you in its browser')
  if (row.control === 'person') return uiText('You’re using its browser')
  if (row.control === 'waiting') return uiText('Handing you its browser…')
  return row.host ? uiText('Browsing %@').replace('%@', () => row.host!) : uiText('Using its browser')
}
