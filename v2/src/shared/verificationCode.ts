import type { Message } from './types'

// The same words the iPhone looks for. Uses of "code" that have nothing to do with signing in:
const others = [
  'source code',
  'exit code',
  'error code',
  'status code',
  'http code',
  'response code',
  'zip code',
  'postal code',
  'area code',
  'country code',
  'dialing code',
  'promo code',
  'promotional code',
  'discount code',
  'coupon code',
  'referral code',
  'voucher code',
  'qr code',
  'bar code',
  'barcode',
  'color code',
  'colour code',
  'hex code',
  'cheat code',
  'dress code',
  'codebase',
  'code block',
  'code snippet',
  'code review',
  'pseudo code',
  'pseudocode',
  'invite code',
  'invitation code',
  'gift code',
  'redeem code',
  'airport code',
  'swift code',
  'iban code',
  'morse code',
  'area-code',
  'zip-code',
]
/** Name a one-time code outright. */
const direct = [
  'verification code',
  'one-time code',
  'one time code',
  'one-time passcode',
  'one time passcode',
  'one-time password',
  'one time password',
  'security code',
  'login code',
  'sign-in code',
  'sign in code',
  'signin code',
  'confirmation code',
  'authentication code',
  'auth code',
  '2fa code',
  'two-factor code',
  'two factor code',
  'mfa code',
  'sms code',
  'email code',
  'text message code',
  'authenticator code',
  'otp code',
  'verification pin',
  'login pin',
  'sign-in pin',
]
/** Pair a plain "code" with its delivery, or with asking for it. */
const contextual = [
  'sent a code',
  'sent you a code',
  'sent the code',
  'emailed a code',
  'emailed you a code',
  'texted a code',
  'texted you a code',
  'code sent to',
  'code was sent',
  'code has been sent',
  'code to your email',
  'code to your phone',
  'code to your inbox',
  'code via email',
  'code via sms',
  'code via text',
  'code by email',
  'code by sms',
  'code by text',
  'code from your email',
  'code from your sms',
  'code from your text',
  'code from your phone',
  'code from your messages',
  'code from your authenticator',
  'code in your email',
  'code in your inbox',
  'code in your messages',
  'code in your texts',
  'enter the code',
  'enter your code',
  'provide the code',
  'share the code',
  'send me the code',
  'send the code',
  'reply with the code',
  'paste the code',
  'give me the code',
  "what's the code",
  'what is the code',
  'need the code',
  'needs a code',
  'needs the code',
  'asking for a code',
  'asking for the code',
  'prompted for a code',
  'prompting for a code',
  'waiting for the code',
  'waiting for a code',
  'type the code',
  'input the code',
  'read me the code',
  'tell me the code',
]
const cues = [
  '?',
  'please',
  'enter',
  'send',
  'share',
  'reply',
  'paste',
  'give',
  'provide',
  'type',
  "what's",
  'what is',
  'need',
  'needs',
  'asking',
  'waiting',
  'sent',
  'emailed',
  'texted',
  'check your',
  'let me know',
  'forward',
  'drop',
  'prompted',
  'prompting',
  'input',
]
/** The Bot already got in. Without a new question after this, it needs nothing. */
const completed = [
  'logged in successfully',
  'signed in successfully',
  'successfully logged in',
  'successfully signed in',
  "i'm logged in",
  'i am logged in',
  "i'm signed in",
  'i am signed in',
  'now logged in',
  'now signed in',
  "we're logged in",
  "we're signed in",
  'login succeeded',
  'sign-in succeeded',
  'verification succeeded',
  'verified successfully',
  'login complete',
  'sign-in complete',
]
const context = [
  'email',
  'inbox',
  'sms',
  'text',
  'phone',
  'message',
  'authenticator',
  'login',
  'log in',
  'sign in',
  'sign-in',
  'signin',
  'verify',
  'verification',
  '2fa',
  'mfa',
  'two-factor',
  'two factor',
  'account',
  'enter',
  'send',
  'share',
  'sent',
]
const has = (words: string[], text: string) => words.some((word) => text.includes(word))

/** True when a reply asks the person for a verification or sign-in code. */
export function asksForCode(raw: string) {
  const lowered = raw.toLowerCase()
  if (!/code|otp|pin|password/.test(lowered)) return false
  const text = lowered
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
  const named =
    has(direct, text) ||
    /\b[4-8][- ]?digit\s+(?:code|pin|passcode)\b/.test(text) ||
    (/\b(?:otp|passcode)\b/.test(text) && has(context, text))
  if (
    !named &&
    !has(
      contextual,
      others.reduce((rest, term) => rest.replaceAll(term, ' '), text),
    )
  )
    return false
  // Prose that only describes a code asks for nothing.
  if (!has(cues, text)) return false
  const end = Math.max(
    ...completed.map((phrase) => {
      const at = text.lastIndexOf(phrase)
      return at < 0 ? -1 : at + phrase.length
    }),
  )
  if (end < 0) return true
  const after = text.slice(end)
  return after.includes('?') || has(direct, after) || has(contextual, after)
}

/** The newest message, when it is the Bot's and still waits for a code. */
export function codeRequest(rows: Message[]) {
  const latest = rows.findLast((row) => row.role === 'user' || row.role === 'assistant')
  return latest?.role === 'assistant' && !latest.commentary && asksForCode(latest.text)
    ? latest.id
    : undefined
}
