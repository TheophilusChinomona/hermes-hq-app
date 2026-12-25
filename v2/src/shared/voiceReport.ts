// Same rules as the iPhone's VoiceReport. Never the words that were said, never an address or a key.
export type VoiceEvent = { at: number; text: string }

export function scrubVoice(text: string, limit = 160) {
  const value = text
    .replace(/\b(?:https?|wss?):\/\/\S+/gi, '(address)')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 (hidden)')
    .replace(
      /\b([A-Za-z_]*(?:token|key|ticket|secret|password|auth|signature|sig)[A-Za-z_]*)=[^\s&'"]+/gi,
      '$1=(hidden)',
    )
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '(hidden)')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '(hidden)')
  return value.length > limit ? value.slice(0, Math.max(0, limit - 1)) + '…' : value
}

const two = (n: number) => String(n).padStart(2, '0')
export function eventLine({ at, text }: VoiceEvent) {
  const time = new Date(at)
  return `${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())}  ${text}`
}

/** What Copy Details copies: the notice, then what led to it, newest last. */
export function copyDetails(
  notice: { title: string; message: string; detail?: string },
  events: VoiceEvent[],
) {
  const text = [notice.title, notice.message, notice.detail]
    .filter((line): line is string => !!line)
    .map((line) => scrubVoice(line, 2000))
  return events.length
    ? [...text, 'Recent voice events:', ...events.map((e) => '  ' + eventLine(e))].join('\n')
    : text.join('\n')
}
