import { app, type MenuItemConstructorOptions } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { nativeGroups, workspaceURL } from '../src/shared/native'

const run = promisify(execFile)
const preview = app.isPackaged && app.name === 'HQ 2 Preview'
const localV2 = app.isPackaged && app.name === 'HQ Bot 2 Local'
// Launch Services reuses an older running helper after an in-place app replacement.
// A versioned path selects this release and still reuses its own open window.
const helper = preview ? `HQ 2 Preview Workspace ${app.getVersion()}.app`
  : localV2 ? 'HQ Bot 2 Local Workspace.app' : 'HQ Workspace.app'
const workspace = app.isPackaged
  ? join(process.resourcesPath, '../Helpers', helper)
  : join(app.getAppPath(), 'release/workspace/HQ Workspace.app')

const fixture = !app.isPackaged && !!process.env.HQ_BOT_TEST_HOME
export function hasWorkspace() {
  if (fixture) return process.env.HQ_BOT_WORKSPACE_FIXTURE === '1'
  return (
    process.platform === 'darwin' && existsSync(join(workspace, 'Contents/Resources/workspace-routes.json'))
  )
}
// This is the versioned, signed helper's source archive from the pinned
// workspace. Only stage bytes for review. Never launch its installer here.
export async function screenSetupArchive() {
  const bytes=await readFile(join(workspace,'Contents/Resources/HermesHQScreenSetup.zip')).catch(()=>undefined)
  const sha256='71ff241d0a3e803b8a457a9df5f91c14df48c1f227893d785974837af0c8de09'
  if(!bytes || bytes.length!==550200 || createHash('sha256').update(bytes).digest('hex')!==sha256)
    throw Error('Use a Mac build with the matching HQ Workspace to attach the screen setup files.')
  return {sha256,data:Uint8Array.from(bytes).buffer}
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
        submenu: entries.map(({ id, title }) => ({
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
