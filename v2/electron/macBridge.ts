import { app, pushNotifications, shell } from 'electron'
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
  }[kind]
  if (!pane) throw Error('Choose an available permission.')
  return shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_' + pane)
}
