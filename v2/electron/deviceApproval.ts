import { say } from './dialogText'
import { app, BrowserWindow, dialog, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { approveWithHello } from './windowsApproval'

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
export async function approveDevice(scope: keyof typeof reasons) {
  const unavailable = 'Unlock isn’t available. Check device sign-in in System Settings.'
  const refused = scope === 'terminal' ? 'Terminal stayed locked.' : 'Device approval cancelled.'
  if (app.isPackaged && process.platform === 'win32') {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) throw Error('Return to this window and try again.')
    return approveWithHello(scope, win.getNativeWindowHandle(), refused, process.resourcesPath)
  }
  if (app.isPackaged && process.platform === 'darwin') {
    return new Promise<void>((resolve, reject) => {
      execFile(
        join(process.resourcesPath, 'HQTerminalUnlock'),
        scope === 'terminal' ? [] : [scope],
        { timeout: 90_000 },
        (err) => {
          if (!err) return resolve()
          reject(Error(err.code === 1 ? refused : unavailable))
        },
      )
    })
  }
  if (!canAuthenticate()) throw Error(unavailable)
  try {
    await systemPreferences.promptTouchID(reasons[scope])
  } catch {
    throw Error(refused)
  }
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
      for (let i = 0; i < 15 && !focused(); i++) await new Promise((resolve) => setTimeout(resolve, 40))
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
