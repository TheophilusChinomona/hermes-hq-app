import { execFile } from 'node:child_process'
import { win32 } from 'node:path'

/** Runs a fixed script in the PowerShell every PC has. Values go in `env`, never into the script's text. */
export function powershell(script: string, values: Record<string, string>, timeout = 60_000) {
  // A module path inherited from a newer PowerShell stops this one from finding its own.
  const { PSModulePath: _modules, ...env } = process.env
  const file = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const text = `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`
  return new Promise<string>((resolve, reject) => {
    execFile(file, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', text],
      { env: { ...env, ...values }, windowsHide: true, timeout, maxBuffer: 1 << 20 },
      (error, stdout) => (error ? reject(error) : resolve(stdout.trim())))
  })
}
