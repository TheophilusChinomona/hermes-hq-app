import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { onThisComputer } from '../../src/shared/computer'

export const windows = process.platform === 'win32'
export const git = windows ? 'git' : '/usr/bin/git'
/** The app's words as they read on the computer running the tests: "this computer" away from a Mac. */
export const here = (text: string) => onThisComputer(text, process.platform)
// For a test of something only the Mac app does, or of a stand-in written as a shell script.
export const macOnly = { skip: windows && 'Not part of the Windows app' }
export const shellScript = { skip: windows && 'Uses a shell script as a stand-in for Hermes' }

// Windows keeps these files private through the user folder's own permissions, and reports no owner-only mode.
export function assertPrivate(path: string) {
  if (!windows) assert.equal(statSync(path).mode & 0o777, 0o600)
}
export const python = windows ? 'python' : 'python3'
