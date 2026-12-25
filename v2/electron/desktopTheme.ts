import type { DesktopThemeResult } from '../src/shared/desktopThemes'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

// Constants, never taken from the window that asks.
const folder = '~/.hermes/desktop-plugins/hermes-hq-theme'
const file = folder + '/plugin.js'
const largest = 256 * 1024

/** Makes the folder, then writes the file. The file is never sent when the folder was refused. */
export async function addDesktopTheme(
  http: GatewayHttp,
  read: () => Promise<string>,
): Promise<DesktopThemeResult> {
  const content = await read()
  if (!content.trim() || Buffer.byteLength(content) > largest)
    throw Error('HQ’s copy of the themes is missing. Reinstall HQ.')
  const post = async (path: string, body: Record<string, unknown>) => {
    try {
      const answer = await http({ profile: 'default', method: 'POST', path, body, timeout: 15000 })
      // Hermes answers ok: true. A proxy's page or an error object must never read as added.
      return answer.ok === false ||
        answer.error !== undefined ||
        answer.detail !== undefined ||
        (answer.ok === undefined && !Object.keys(answer).length)
        ? -1
        : 200
    } catch (error) {
      return error instanceof GatewayHttpError ? error.status : 0
    }
  }
  for (const [path, body] of [
    ['/api/files/mkdir', { path: folder }],
    ['/api/fs/write-text', { path: file, content }],
  ] as const) {
    const status = await post(path, body)
    if (status !== 200) return { added: false, status }
  }
  return { added: true }
}
