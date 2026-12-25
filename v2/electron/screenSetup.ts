import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { record } from '../src/shared/identity'
import type { DisplayStatus } from '../vendor/hermes/gateway-contract.generated'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

// Staged from the pinned native archive. Only attach verified bytes for review.
export async function screenSetupArchive(directory: string) {
  const bytes = await readFile(join(directory, 'HermesHQScreenSetup.zip')).catch(() => undefined)
  const sha256 = '48c52262e8edc58f270af778d5182b614c11f95d57c4b704823af7106845aee3'
  if (!bytes || bytes.length !== 537549 || createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw Error('The Mac screen setup files are missing or damaged. Reinstall HQ Bot and try again.')
  return { sha256, data: Uint8Array.from(bytes).buffer }
}

/** The Mac screen plugin's health under its current name, or the one from before the rename. */
export async function screenHealth(http: GatewayHttp): Promise<Record<string, unknown>> {
  for (const path of ['/api/plugins/hermes-hq-screen/health', '/api/plugins/dispatch-screen/health']) {
    try {
      return await http({ profile: 'default', path, timeout: 8000 })
    } catch (error) {
      if (!(error instanceof GatewayHttpError && error.status === 404)) throw error
    }
  }
  return {}
}

export async function checkScreenSetup(
  http: GatewayHttp,
  _profile: string,
  status?: Pick<DisplayStatus, 'display' | 'installed' | 'running' | 'supported' | 'missing' | 'blocker'>,
) {
  const health = await screenHealth(http)
  if (health.installed !== true) return 'The Mac screen plugin is not loaded in this gateway.'
  if (health.platform !== 'darwin') return 'Mac screen sharing needs a Mac gateway.'
  if (health.ok !== true || !Array.isArray(health.drift) || health.drift.length)
    return 'Check the screen plugin’s compatibility with this Hermes version.'
  if (health.enabled !== true) return 'Enable screen sharing on the gateway Mac.'
  if (health.blocker || status?.blocker) return 'Check the screen sharing warning on the gateway Mac.'
  if (!status?.supported || !status.installed || status.missing?.length || status.display !== 'This Mac')
    return 'Check this Bot’s screen access and finish loading the Mac screen setup.'
  const helper = record(health.helper)
  const permissions = record(helper.tcc)
  if (helper.ok !== true) return 'Open Hermes HQ Screen on the Mac and check its status.'
  if (permissions.screen !== true) return 'Allow Screen Recording for Hermes HQ Screen on the Mac.'
  if (helper.paused || helper.locked || helper.capture_error)
    return 'Unlock the Mac and resume sharing in Hermes HQ Screen.'
  if (health.control !== true) return 'Viewing is ready. Enable control to use the pointer and keyboard.'
  if (permissions.events !== true)
    return 'Allow Accessibility for Hermes HQ Screen on the Mac to use control.'
  if (helper.secure_input) return 'Secure input is active on the Mac. Finish typing there first.'
  return status.running
    ? 'Viewing and control are ready.'
    : 'The Mac screen helper is ready. Start sharing on the Mac.'
}
