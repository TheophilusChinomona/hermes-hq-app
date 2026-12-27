import { app, type MenuItemConstructorOptions } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { nativeGroups, workspaceURL } from '../src/shared/native'

// Older pin IDs still resolve through openRail. Avoid offering a second
// sign-in through the helper for actions that now have an in-window route.
const localRoutes = new Set(['home','workspace-gateways','usage','command-center','settings','config:voice','connectors','composio'])
const run = promisify(execFile)
const preview = app.isPackaged && app.name === 'HQ 2 Preview'
const localV2 = app.isPackaged && app.name === 'HQ Bot 2 Local'
// Launch Services reuses an older running helper after an in-place app replacement.
// A versioned path selects this release and still reuses its own open window.
const helper = preview ? `HQ 2 Preview Workspace ${app.getVersion()}.app`
  : localV2 ? 'HQ Bot 2 Local Workspace.app' : 'HQ Workspace.app'
const workspace = app.isPackaged
  ? join(process.resourcesPath, '../Helpers', helper)
  : join(app.getAppPath(), 'release/workspace', process.arch === 'x64' ? 'x64' : '', 'HQ Workspace.app')

const fixture = !app.isPackaged && !!process.env.HQ_BOT_TEST_HOME
export function hasWorkspace() {
  if (fixture) return process.env.HQ_BOT_WORKSPACE_FIXTURE === '1'
  return (
    process.platform === 'darwin' && existsSync(join(workspace, 'Contents/Resources/workspace-routes.json'))
  )
}
export async function openWorkspace({ id }: { id: string }) {
  const url = workspaceURL(id)
  if (!hasWorkspace()) throw new Error('This build does not include HQ Workspace.')
  if (fixture) return
  // Explicitly select the bundled viewer. Do not route through the system's default URL handler.
  try {
    const target = preview ? url.replace('hqbot-workspace:', 'hqbot-preview2-workspace:')
      : localV2 ? url.replace('hqbot-workspace:', 'hqbot-local2-workspace:') : url
    await run('/usr/bin/open', ['-a', workspace, target], { timeout: 15000 })
  } catch {
    throw new Error('Could not open HQ Workspace. Check the installed app.')
  }
}
export function workspaceMenu(failed: () => void, gateways: () => void): MenuItemConstructorOptions[] {
  if (!hasWorkspace()) return []
  return [
    {
      label: 'HQ Workspace',
      submenu: nativeGroups.map(({ group, entries }) => ({
        label: group,
        submenu: entries.filter(entry=>!localRoutes.has(entry.id)).map(({ id, title }) => ({
          label: title.replaceAll('&', '&&'),
          click: () => {
            if (id === 'gateway') gateways()
            else void openWorkspace({ id }).catch(failed)
          },
        })),
      })),
    },
  ]
}
