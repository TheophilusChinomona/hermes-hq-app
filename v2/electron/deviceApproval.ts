import { say } from './dialogText'
import { app, BrowserWindow, dialog, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { approveWithHello } from './windowsApproval'
import { approveWithPolkit, LinuxApprovalError, type PolkitRun } from './linuxApproval'
import { waitForFocus } from './focusWait'

function canAuthenticate(){
  try{return systemPreferences.canPromptTouchID()}
  catch{return false}
}

const reasons = {
  terminal: 'unlock Terminal',
  reveal: 'reveal a saved value',
  deviceAccess: 'allow Bots on this gateway to use the selected Mac services',
  vault: 'change access to saved passwords',
  phone: 'approve a phone service change',
  management:'approve OpenClaw management access',
  gatewayEdit:'approve a sensitive OpenClaw change',
}

const linuxApproval: Partial<Record<keyof typeof reasons, [string, string, string]>> = {
  terminal: ['Allow Terminal on this computer?', 'Anyone who can open Terminal can run commands, read files and make changes as the user running Hermes. This permission only applies to this computer.', 'Allow Terminal'],
  deviceAccess: ['Allow Device Access?', 'Bots on this gateway can use the selected services after you confirm.', 'Allow Device Access'],
  phone: ['Approve the phone service change?', 'The change applies to the selected phone service after you confirm.', 'Approve'],
  management: ['Allow OpenClaw management access?', 'OpenClaw can manage this connection after you confirm.', 'Allow'],
  gatewayEdit: ['Approve this OpenClaw change?', 'The selected change applies to the gateway after you confirm.', 'Approve'],
}
type LinuxNoticeScope = 'reveal' | 'vault' | 'pairing'
const linuxPolkitNotice: Record<LinuxNoticeScope, [string, string]> = {
  reveal: [
    'Reveal a saved value?',
    'An administrator password is needed. Enter it in the system prompt to reveal this value.',
  ],
  pairing: [
    'Create a device invitation?',
    'An administrator password is needed. Enter it in the system prompt to create this invitation.',
  ],
  vault: [
    'Change access to saved passwords?',
    'An administrator password is needed. Enter it in the system prompt to continue.',
  ],
}
const linuxUnavailable =
  'Administrator approval was not granted. Check that polkit and an authentication agent are installed and running, and that the administrator password was accepted.'
type NativeScope = keyof typeof reasons
export type DeviceApprovalScope = NativeScope | 'gatewayReveal' | 'gatewayPairing'

/** OpenClaw's reveal actions keep their native approval on Mac/Windows and use polkit on Linux. */
export function clawApprovalScope(scope?: 'reveal' | 'pairing') {
  return scope === 'reveal'
    ? ('gatewayReveal' as const)
    : scope === 'pairing'
      ? ('gatewayPairing' as const)
      : ('gatewayEdit' as const)
}

function linuxApprovalAction(scope: DeviceApprovalScope) {
  if (scope === 'reveal' || scope === 'vault') return { polkit: scope, notice: scope } as const
  if (scope === 'gatewayReveal') return { polkit: 'reveal', notice: 'reveal' } as const
  if (scope === 'gatewayPairing') return { polkit: 'reveal', notice: 'pairing' } as const
  return undefined
}

function showLinuxPolkitNotice(scope: LinuxNoticeScope, refused: string) {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(win => !win.isDestroyed() && win.isVisible())
  if (!win || win.isDestroyed()) throw Error('Return to HQ Bot and try again.')
  const [message, detail] = linuxPolkitNotice[scope]
  const choice = dialog.showMessageBoxSync(win, {
    type: 'info', message: say(message), detail: say(detail), buttons: [say('Cancel'), say('Continue')], cancelId: 0, defaultId: 0, noLink: true,
  })
  if (choice !== 1) throw Error(refused)
}

export async function approveDevice(scope: DeviceApprovalScope, polkitRun?: PolkitRun) {
  const action = linuxApprovalAction(scope)
  const nativeScope: NativeScope = scope === 'gatewayReveal' || scope === 'gatewayPairing' ? 'gatewayEdit' : scope
  const unavailable = 'Unlock isn’t available. Check device sign-in in System Settings.'
  const refused = nativeScope === 'terminal' ? 'Terminal stayed locked.' : 'Device approval cancelled.'
  if (app.isPackaged && process.platform === 'win32') {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) throw Error('Return to this window and try again.')
    return approveWithHello(nativeScope, win.getNativeWindowHandle(), refused, process.resourcesPath)
  }
  if (app.isPackaged && process.platform === 'darwin') {
    return new Promise<void>((resolve, reject) => {
      execFile(
        join(process.resourcesPath, 'HQTerminalUnlock'),
        nativeScope === 'terminal' ? [] : [nativeScope],
        { timeout: 90_000 },
        (err) => {
          if (!err) return resolve()
          reject(Error(err.code === 1 ? refused : unavailable))
        },
      )
    })
  }
  if (process.platform === 'linux') {
    // Reveal, pairing and vault need a real system unlock. A click in a dialog is not enough.
    if (action) {
      showLinuxPolkitNotice(action.notice, refused)
      try {
        await approveWithPolkit(action.polkit, polkitRun)
      } catch (error) {
        if (error instanceof LinuxApprovalError && error.outcome === 'cancelled') throw Error(refused)
        throw Error(linuxUnavailable)
      }
      return
    }
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(win => !win.isDestroyed() && win.isVisible())
    if (!win || win.isDestroyed()) throw Error('Return to HQ Bot and try again.')
    const prompt = linuxApproval[nativeScope]
    if (!prompt) throw Error(linuxUnavailable)
    const [message, detail, button] = prompt
    const approved = dialog.showMessageBoxSync(win, {
      type: 'warning', message: say(message), detail: say(detail), buttons: [say('Cancel'), say(button)], cancelId: 0, defaultId: 0, noLink: true,
    }) === 1
    if (!approved) throw Error(refused)
    return
  }
  if (canAuthenticate()) {
    try {
      await systemPreferences.promptTouchID(reasons[nativeScope])
    } catch {
      throw Error(refused)
    }
    return
  }
  throw Error(unavailable)
}

// The privileged app renderer only receives completion. The value is shown
// in a native sheet, never in a renderer DOM, preload event or clipboard.
export function deviceSheet(owns: (win: BrowserWindow) => boolean) {
  const win = BrowserWindow.getFocusedWindow()
  const focused = () => !!win && !win.isDestroyed() && win.isFocused() && win.isVisible() && owns(win)
  if (!win || !focused()) throw Error('Return to this Bot before continuing.')
  return {
    focused,
    async approve() {
      await approveDevice('reveal')
      const restored = await waitForFocus(focused)
      if (process.platform === 'linux' && !restored) throw Error('Return to this Bot before continuing.')
    },
    hideOnBlur(hide: () => void) {
      win.once('blur', hide)
      win.once('closed', hide)
      return () => {
        win.off('blur', hide)
        win.off('closed', hide)
      }
    },
    async display(label: string, value: string, signal: AbortSignal) {
      if (signal.aborted || !focused()) return
      await dialog.showMessageBox(win, {
        type: 'none',
        message: label,
        detail: value,
        buttons: [say('Hide')],
        noLink: true,
        signal,
        cancelId: 0,
      })
    },
  }
}
