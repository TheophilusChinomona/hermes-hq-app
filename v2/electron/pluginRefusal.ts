import { maskSecrets } from '../src/shared/maskSecrets'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'

/** Untrusted text from a plugin or the gateway, on one line and with credentials masked. */
export const pluginText = (v: unknown) =>
  typeof v === 'string'
    ? maskSecrets(v)
        .replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .trim()
        .slice(0, 500)
    : ''

export type PluginRefusal = {
  reason: string
  /** The plugin runs a Bot somewhere else. Only this refusal may be overridden. */
  elsewhere: boolean
}
/** Hermes answered and refused, rather than failing to answer. */
export function pluginRefusal(error: unknown): PluginRefusal | undefined {
  if (!(error instanceof JsonRpcGatewayError) || error.code !== 5026) return
  const elsewhere = /while it is running profile(\(s\)|s)? .* elsewhere/i.test(error.message)
  // The command line option means nothing here. The confirmation is the button.
  const reason = pluginText(error.message.replace(/,? or pass --force\b/i, ''))
  return reason ? { reason, elsewhere } : undefined
}
