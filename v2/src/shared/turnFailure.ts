import { uiText } from './localization'
import { notificationPreview } from './notificationPreview'

// Match HermesKit NotificationText.errorReason, so a failed turn reads the same on every device.
const limit = /\b429\b|usage[_ ]limit|rate[_ ]?limit|quota (?:is )?(?:exhausted|exceeded)|too many requests/i
const elsewhere = /open in another Hermes window|another live owner|SESSION_NOT_OWNED|session has another/i
const waits = [
  /retry after\s+(\d+(?:\.\d+)?)\s*s/i,
  /resets?_in_seconds["'\s:=]+(\d+)/i,
  /retry-after["'\s:=]+(\d+)/i,
  /resets? in\s+(\d+)\s*s(?:ec(?:ond)?s?)?\b/i,
]
const known: Record<string, string> = {
  auth: 'the AI service rejected the sign-in',
  auth_permanent: 'the AI service rejected the sign-in',
  billing: 'out of credits',
  context_overflow: 'this conversation is too long',
  payload_too_large: 'this message is too large',
  timeout: 'the reply timed out',
  stream_drop: 'the reply was cut off',
  overloaded: 'the AI service is overloaded',
  server_error: 'the AI service had a problem',
  model_not_found: 'this model isn’t available',
  content_policy_blocked: 'the AI service declined this request',
  disk_full: 'the disk on Hermes’s computer is full',
  loop_error: 'Hermes got stuck in a loop',
}
const lowered = new Set(['usage', 'this', 'the', 'your', 'that', 'a', 'an', 'it', 'there'])

/** A reason as the end of a sentence: no final period, and an ordinary first word in lower case. */
export function errorSentence(reason: string) {
  const text = reason.trim().replace(/\.+$/, '')
  const word = /^[A-Za-z]*/.exec(text)![0].toLowerCase()
  return lowered.has(word) ? text.slice(0, 1).toLowerCase() + text.slice(1) : text
}

export type FailureFacts = { code?: string; provider?: string; resetsAt?: number }
export function failureReason(
  error: string,
  { code, provider, resetsAt }: FailureFacts = {},
  now = Date.now(),
  locale?: string,
) {
  if (code === 'rate_limit' || code === 'upstream_rate_limit' || limit.test(error)) {
    let at = resetsAt ? resetsAt * 1000 : undefined
    const stamp = at ? undefined : /resets?_at["'\s:=]+(\d{10})\b/i.exec(error)?.[1]
    if (stamp) at = Number(stamp) * 1000
    for (const wait of waits) {
      if (at) break
      const seconds = wait.exec(error)?.[1]
      if (seconds) at = now + Number(seconds) * 1000
    }
    const name = provider ? provider[0].toUpperCase() + provider.slice(1) : ''
    const until = at && at > now && at - now < 366 * 86400000 ? new Date(at) : undefined
    const reached = name
      ? uiText(until ? '%1$@ usage limit reached until %2$@' : '%1$@ usage limit reached')
      : uiText(until ? 'usage limit reached until %2$@' : 'usage limit reached')
    const same = until?.toDateString() === new Date(now).toDateString()
    const when =
      until?.toLocaleString(locale, {
        hour: 'numeric',
        minute: '2-digit',
        ...(same ? {} : { weekday: 'short', month: 'short', day: 'numeric' }),
      }) ?? ''
    return errorSentence(reached.replace('%1$@', () => name).replace('%2$@', () => when))
  }
  if (code === 'SESSION_NOT_OWNED' || elsewhere.test(error)) return uiText('this chat is open somewhere else')
  if (code && Object.hasOwn(known, code)) return uiText(known[code])
  const plain = notificationPreview(error, 150)
  return errorSentence(/^(.{12,}?[.!?])\s/.exec(plain)?.[1] ?? plain)
}

/** The alert's own line. Private details in the gateway's text are masked before anything is cut. */
export function failureAlert(error: string, facts?: FailureFacts, now?: number, locale?: string) {
  // HQ's own stand-in for a turn that gave no reason.
  const reason = failureReason(
    /^(?:Hermes could not|OpenClaw couldn’t) finish this reply\.$/.test(error) ? '' : error,
    facts,
    now,
    locale,
  )
  return reason
    ? uiText('Couldn’t finish: %@').replace('%@', () => reason)
    : uiText('Couldn’t finish this reply')
}
/** The code and provider a gateway sends beside a failed turn's text. */
export function failureFacts(payload: Record<string, unknown>): FailureFacts {
  const surface = payload.error_surface
  if (!surface || typeof surface !== 'object') return {}
  const { code, provider_label: label, provider, resets_at: at } = surface as Record<string, unknown>
  const name =
    (typeof label === 'string' && label.trim()) || (typeof provider === 'string' && provider.trim()) || ''
  return {
    ...(typeof code === 'string' ? { code } : {}),
    ...(name ? { provider: name.slice(0, 80) } : {}),
    ...(typeof at === 'number' && Number.isFinite(at) && at > 0 ? { resetsAt: at } : {}),
  }
}
