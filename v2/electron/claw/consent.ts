import { record, string } from '../../src/shared/identity'
import { OpenClawError } from '../../src/shared/openClaw'

type Challenge = { kind: 'capabilities' | 'policy'; pluginId: string; token?: string; wider: boolean }
const pending = new WeakMap<Error, Challenge>()
// Do not add grant tokens or raw gateway error text to serializable errors.
export function pluginChallenge(method: string, raw: unknown) {
  if (method !== 'plugins.install' && method !== 'plugins.setEnabled') return
  const error = record(raw),
    details = record(error.details ?? error.data)
  const code = string(
    details.capabilityConsentCode ??
      details.installPolicyCode ??
      details.detailCode ??
      details.code ??
      error.code,
  ).toUpperCase()
  const capability = code === 'PLUGIN_CAPABILITY_CONSENT_REQUIRED'
  if (
    !capability &&
    (method !== 'plugins.install' || code !== 'INSTALL_POLICY_WARNING_ACKNOWLEDGEMENT_REQUIRED')
  )
    return
  const failure = new OpenClawError('PLUGIN_REVIEW', 'OpenClaw needs a separate plugin permission review.')
  const token = string(details.reviewToken)
  if (capability && (!token || token.length > 16384 || /[\x00-\x1F\x7F]/.test(token))) return failure
  pending.set(failure, {
    kind: capability ? 'capabilities' : 'policy',
    pluginId: string(details.pluginId),
    token: capability ? token : undefined,
    wider: details.widened === true || Object.keys(record(details.widened)).length > 0,
  })
  return failure
}
export const consentFor = (error: unknown) => (error instanceof Error ? pending.get(error) : undefined)
