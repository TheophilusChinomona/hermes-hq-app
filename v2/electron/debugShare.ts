import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import { maskSecrets } from '../src/shared/maskSecrets'
import { string } from '../src/shared/identity'

export type DebugShare = { reference: string; expires?: string }
export type DebugShareOps = { shareDebugReport: [{ profile: string; confirmed: true }, DebugShare] }

/** Send one bot's redacted logs privately to Nous. The gateway waits for the upload, and nothing here retries it. */
export async function shareDebugReport(http: GatewayHttp, q: DebugShareOps['shareDebugReport'][0]): Promise<DebugShare> {
  if (q.confirmed !== true) throw Error('Review what is shared before sending the report.')
  let result
  try {
    result = await http({
      profile: q.profile,
      includeDefaultProfile: true,
      path: '/api/ops/debug-share',
      method: 'POST',
      // Only this field. Older gateways read `consent` as agreement to a public paste.
      body: { nous_consent: true, lines: 200 },
      timeout: 180000,
      explain: true,
    })
  } catch (error) {
    if (!(error instanceof GatewayHttpError)) throw error
    if ([404, 405].includes(error.status)) throw Error('This gateway cannot share reports with Nous. Update Hermes and try again.')
    if (error.status === 400) throw Error('This gateway expects a different kind of report. Update Hermes and try again.')
    if (error.status === 502) throw Error(error.reason?.message || 'The upload to Nous failed. Try again.')
    throw error
  }
  const reference = maskSecrets(string(result.upload_id).trim())
  if (result.ok !== true || result.destination !== 'nous' || !/^[\w.:-]{1,200}$/.test(reference))
    throw Error('The gateway did not confirm that Nous received the report.')
  const time = typeof result.expires_at === 'number' ? result.expires_at * 1000 : Date.parse(string(result.expires_at))
  return { reference, ...(time > 0 && time < 8.64e15 ? { expires: new Date(time).toISOString() } : {}) }
}
