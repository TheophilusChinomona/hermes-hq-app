import { string } from './identity'
import { scrubCredentials } from './transcript'
import { readableThought } from './timeline'

export const endsWait = new Set([
  'error',
  'message.complete',
  'message.delta',
  'message.interim',
  'message.start',
  'reasoning.available',
  'reasoning.delta',
  'tool.complete',
  'tool.generating',
  'tool.start',
])
export const endsThinking = new Set([...endsWait].filter((name) => name !== 'reasoning.delta'))

const clean = (value: string, limit = 360) =>
  scrubCredentials(value.split(/\r?\n/, 1)[0])
    .replace(/\b(?:https?|wss?):\/\/\S+/gi, '[address]')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, limit)
// The gateway names the host it cannot reach. Only this fixed text leaves the main process.
const offline = '🌐 Waiting for network'
export const networkWait = 'Waiting for network · continues by itself'
export function networkState(raw: unknown): 'waiting' | 'over' | undefined {
  const value = string(raw).trim()
  if (value.startsWith(offline)) return 'waiting'
  if (/^🌐 Network (?:back|wait limit)\b/.test(value)) return 'over'
}
export function providerWait(raw: unknown) {
  const value = string(raw).trim()
  if (networkState(value) === 'waiting') return networkWait
  if (
    !/^(?:⏳|⚠|↻|⚙)\uFE0F?\s*(?:(?:still\s+)?waiting on|loading|processing prompt|no (?:output|response)|model returned|rate limited|provider (?:overloaded|temporarily unavailable))\b/i.test(
      value,
    )
  )
    return
  return clean(value.replace(/^(?:⏳|⚠|↻|⚙)\uFE0F?\s*/, ''))
}
export function fallbackText(p: Record<string, unknown>) {
  const value = string(p.text).trim()
  if (
    p.kind !== 'fallback' &&
    !/\b(?:model fallback|provider fallback|switch(?:ed|ing) to fallback|primary model restored)\b/i.test(
      value,
    )
  )
    return
  const line = value.replace(/^(?:⏳|⚠|↻|⚙)\uFE0F?\s*/, '')
  // The provider's reason can wrap, and the model that answered is named after it.
  const long = /^(?:model|provider) fallback:/i.test(line)
  return clean(long ? line.replace(/\s*\r?\n\s*/g, ' ') : line, long ? 2000 : 360) || undefined
}
export function outputRisk(p: Record<string, unknown>) {
  const risk = string(p.risk).trim()
  if (!risk) return
  return (
    (p.redacted ? 'Output redacted' : 'Review this output') +
    (/^[a-z][\w -]{0,60}$/i.test(risk) ? ' · ' + risk.replaceAll('_', ' ') : '')
  )
}

// Preserve the timing signal without sending private deltas, unrecognized
// spinner text, raw provider diagnostics or risk findings across IPC.
export function activityPayload(type: string, p: Record<string, unknown>): Record<string, unknown> {
  const hidden = p.channel === 'analysis' || p.display_kind === 'internal' || p.display_kind === 'hidden'
  switch (type) {
    case 'reasoning.delta':
    case 'tool.generating':
      return {}
    case 'reasoning.available':
      return { text: hidden ? undefined : readableThought(p.text) }
    case 'thinking.delta': {
      const wait = hidden ? undefined : providerWait(p.text)
      return { text: wait === networkWait ? offline : wait ? '⏳ ' + wait : undefined }
    }
    case 'status.update': {
      const network = hidden ? undefined : networkState(p.text)
      if (network) return { kind: p.kind, text: network === 'waiting' ? offline : '🌐 Network back' }
      return { kind: p.kind, text: hidden ? undefined : fallbackText(p) }
    }
    case 'tool.output_risk':
      return {
        tool_id: p.tool_id,
        risk: /^[a-z][\w -]{0,60}$/i.test(string(p.risk)) ? p.risk : 'sensitive content',
        redacted: p.redacted === true,
      }
    default:
      return { ...p }
  }
}
