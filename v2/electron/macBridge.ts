import { app, pushNotifications, shell, systemPreferences } from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { record } from '../src/shared/identity'
import type { AccessKind } from '../src/shared/macAccess'
import type { MacBridge } from './macAccess'
import type { PushNative } from './macPush'

export function nativeMacPush(): PushNative | undefined {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  try {
    const native = require(join(process.resourcesPath, 'HQReminders.node')) as PushNative
    if (!native.pushTopic()) return
    return {
      pushTopic: native.pushTopic,
      pushPermission: native.pushPermission,
      observePush: native.observePush,
      localPush: native.localPush,
      register: () => pushNotifications.registerForAPNSNotifications(),
      unregister: () => pushNotifications.unregisterForAPNSNotifications(),
    }
  } catch { return }
}

export type AlertPermission = 'allowed' | 'ask' | 'denied' | 'unavailable'
// Only a packaged app has its own row in Notifications.
export function nativeAlerts(): { app: string; permission: () => Promise<AlertPermission>
  rank?: (id: string, relevance: number) => void } | undefined {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  try {
    const native = require(join(process.resourcesPath, 'HQReminders.node')) as {
      alertApp(): string
      alertPermission(): Promise<AlertPermission>
      rankAlert?(id: string, relevance: number): void
    }
    if (typeof native.alertPermission !== 'function') return
    return { app: native.alertApp(), permission: native.alertPermission,
      ...(typeof native.rankAlert === 'function' ? { rank: native.rankAlert } : {}) }
  } catch { return }
}

/** Where the bundled Tile widget looks, when this build carries one. */
export function nativeWidgets(): { folder: string } | undefined {
  const id = nativeAlerts()?.app
  if (!id || !existsSync(join(process.resourcesPath, '../PlugIns/HQBotWidgets.appex'))) return
  return { folder: join(homedir(), 'Library/Application Support', id + '.widgets') }
}

// Native modules run inside the bundle with the privacy descriptions that
// appear in System Settings. Do not ask for access in the dev Electron app.
export function nativeMacAccess(): MacBridge | undefined {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  let native: { run: (request: string) => Promise<string> }
  try {
    native = require(join(process.resourcesPath, 'HQMacAccess.node'))
    if (typeof native.run !== 'function') return
  } catch {
    // An older preview or an unsupported installation still has working chat.
    return
  }
  return async (request) => {
    try {
      return record(JSON.parse(await native.run(JSON.stringify(request))))
    } catch {
      throw Error('Could not reach the Mac service.')
    }
  }
}
export function macPrivacy(kind: AccessKind) {
  const pane = {
    location: 'LocationServices',
    calendar: 'Calendars',
    reminders: 'Reminders',
    photos: 'Photos',
    contacts: 'Contacts',
    music: 'Automation',
    drafts: '',
    alarms: '',
  }[kind]
  if (!pane) throw Error('Choose an available permission.')
  return shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_' + pane)
}

/** Whether macOS lets HQ record. `open` shows the switch in System Settings. */
export async function microphoneAccess(open?: boolean) {
  if (process.platform !== 'darwin') return { status: 'unknown' as const }
  if (open === true) await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone')
  return { status: systemPreferences.getMediaAccessStatus('microphone') }
}
