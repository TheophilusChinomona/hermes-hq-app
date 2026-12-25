import { execFile } from 'node:child_process'
import { dirname } from 'node:path'

export type CameraOps = {
  camera: [{ action: 'ready' | 'start' | 'stop' }, { ready: boolean; denied?: boolean }]
}

/** A hardened app without the camera entitlement can never open one, whatever System Settings says. */
export function mayUseCamera(signature: string) {
  const hardened = /flags=0x[0-9a-f]+\([^)]*\bruntime\b[^)]*\)/i.test(signature)
  return !hardened || /<key>com\.apple\.security\.device\.camera<\/key>\s*<true\s*\/>/.test(signature)
}
export function signature(exe: string) {
  return new Promise<string>((resolve) => {
    // …/HQ Bot.app/Contents/MacOS/HQ Bot
    execFile(
      '/usr/bin/codesign',
      ['-dv', '--entitlements', '-', '--xml', dirname(dirname(dirname(exe)))],
      { timeout: 10_000 },
      (error, stdout, stderr) => resolve(error ? 'flags=0x10000(runtime)' : stderr + '\n' + stdout),
    )
  })
}

/** Windows that have the camera sheet open. Only those may capture video, and only without sound. */
export class CameraGrants {
  private open = new Set<number>()
  start(id: number) {
    this.open.add(id)
  }
  stop(id: number) {
    this.open.delete(id)
  }
  allows(id: number, types: readonly string[] | undefined) {
    return this.open.has(id) && types?.length === 1 && types[0] === 'video'
  }
}
