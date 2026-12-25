import { accessSync, constants, statSync } from 'node:fs'
import { win32 } from 'node:path'

export type GitCommand = { bin: string; env: Record<string, string> }

const isFile = (path: string) => {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

// macOS and Linux have one fixed, system-owned Git. Windows has none, and it looks for a bare "git" in the working
// folder first, so a repository could supply its own git.exe. Only ever run one found at an absolute path.
export function gitCommand(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = isFile,
): GitCommand | undefined {
  if (platform !== 'win32') return { bin: '/usr/bin/git', env: { PATH: '/usr/bin:/bin' } }
  const value = (name: string) => {
    const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
    return (key && env[key]) || undefined
  }
  const folders = [
    ...[value('ProgramFiles'), value('ProgramW6432'), value('ProgramFiles(x86)')].map((dir) => dir && win32.join(dir, 'Git', 'cmd')),
    value('LOCALAPPDATA') && win32.join(value('LOCALAPPDATA')!, 'Programs', 'Git', 'cmd'),
    ...(value('PATH') ?? '').split(';').map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')),
  ].filter((dir): dir is string => !!dir && /^[A-Za-z]:[\\/]/.test(dir))
  const bin = folders.map((dir) => win32.join(dir, 'git.exe')).find(exists)
  if (!bin) return
  const system = value('SystemRoot') ?? 'C:\\Windows'
  return { bin, env: { PATH: [win32.dirname(bin), win32.join(system, 'System32')].join(';'), SystemRoot: system } }
}
