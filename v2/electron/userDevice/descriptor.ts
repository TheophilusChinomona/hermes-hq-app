// Adapted from Hermes Agent v1.1.0 (MIT), apps/desktop/electron/user-device/descriptor.ts.
// HQ changes: macOS only.
// What this Mac looks like to a remote agent: OS version, the bash `device.exec`
// runs, the start and temp folders, and whether cua-driver (computer use) is
// installed. Host facts arrive through `DescriptorHost` so tests need no real Mac.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { UserDeviceDescriptor } from '../../vendor/hermes/user-device'

export interface DescriptorHost {
  arch: string
  hostname: string
  username: string
  home: string
  tmpdir: string
  release: string
  appVersion: string
  /** `<hermes home>/tools`, where Hermes installs cua-driver. */
  hermesToolsDirs: string[]
  exists: (file: string) => boolean
  readdir: (dir: string) => string[]
  run: (file: string, args: string[]) => string
  findOnPath: (command: string) => null | string
}

export function realDescriptorHost(
  partial: Pick<DescriptorHost, 'appVersion' | 'findOnPath' | 'hermesToolsDirs'>
): DescriptorHost {
  return {
    arch: process.arch,
    exists: file => {
      try {
        return fs.statSync(file).isFile()
      } catch {
        return false
      }
    },
    home: os.homedir(),
    hostname: os.hostname(),
    readdir: dir => fs.readdirSync(dir),
    release: os.release(),
    run: (file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 5000 }),
    tmpdir: os.tmpdir(),
    username: os.userInfo().username,
    ...partial
  }
}

function macosVersion(host: DescriptorHost): string {
  try {
    return `macOS ${host.run('/usr/bin/sw_vers', ['-productVersion']).trim()}`
  } catch {
    return `macOS (Darwin ${host.release})`
  }
}

/** Bash, never a bare `/bin/sh`: the backend's device scripts use `builtin`, `source` and arrays, which dash lacks. */
function deviceShell(host: DescriptorHost): null | string {
  return ['/bin/bash', '/usr/bin/bash'].find(host.exists) ?? host.findOnPath('bash')
}

/** Inside an install. The app bundle comes first: its signature holds the screen and input permissions. */
export const CUA_DRIVER_FILES = [path.join('CuaDriver.app', 'Contents', 'MacOS', 'cua-driver'), 'cua-driver']

/**
 * The newest PM install under a Hermes tools dir, else cua-driver on PATH. The pinned PM copy
 * wins, as it does for the backend's own driver (`resolve_cua_driver_cmd`): a stale driver left
 * on PATH (`~/.local/bin`) may predate the runtime contract the backend speaks.
 */
export function findCuaDriver(host: DescriptorHost): null | string {
  for (const root of host.hermesToolsDirs) {
    let entries: string[]

    try {
      entries = host.readdir(root)
    } catch {
      continue
    }

    const found = entries
      .filter(entry => entry.startsWith('cua-driver-'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .flatMap(entry => CUA_DRIVER_FILES.map(name => path.join(root, entry, name)))
      .find(host.exists)

    if (found) {
      return found
    }
  }

  return host.findOnPath('cua-driver')
}

export interface DeviceFacts {
  descriptor: Omit<UserDeviceDescriptor, 'mode'>
  /** The spawnable shell, native path (null: commands cannot run). */
  shellExecutable: null | string
  /** The cua-driver commands run with: its dir is prepended to the exec PATH so `cua-driver` names it. */
  cuaDriver: null | string
}

export function detectDeviceFacts(host: DescriptorHost, deviceId: string): DeviceFacts {
  const shellExecutable = deviceShell(host)
  const cuaDriver = findCuaDriver(host)

  return {
    cuaDriver,
    descriptor: {
      app_version: host.appVersion,
      arch: host.arch,
      computer_use: cuaDriver !== null,
      cwd: host.home,
      device_id: deviceId,
      home: host.home,
      hostname: host.hostname,
      os: 'macos',
      os_version: macosVersion(host),
      shell: shellExecutable ?? 'bash (not installed)',
      shell_available: shellExecutable !== null,
      temp_dir: host.tmpdir,
      username: host.username
    },
    shellExecutable
  }
}
