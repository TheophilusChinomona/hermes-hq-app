import { jsonRecord } from './chatCards'
import { record, string } from './identity'

const connector = (name: unknown) => /^connectors__[a-z0-9_-]+__.+$/i.test(string(name))
/** A connected app's own tool, called directly or through the bridge that wraps several. */
function connectorCall(name: string | undefined, args: string | undefined) {
  if (connector(name)) return true
  if (name !== 'tool_call') return false
  const input = jsonRecord(args)
  return (Array.isArray(input.calls) ? input.calls : [input]).some((call) => connector(record(call).name))
}
/**
 * The call was sent and no answer showed how it ended, so it may already have happened in the app.
 * Gateways before 1.1 never say so, and their failures stay plain failures.
 */
export function connectorOutcomeUnknown(call: { name?: string; args?: string }, row: object, ...results: unknown[]) {
  return connectorCall(call.name, call.args) &&
    (record(row).effect_disposition === 'unknown' || results.some((result) => record(jsonRecord(result).error).code === 'OUTCOME_UNKNOWN'))
}
