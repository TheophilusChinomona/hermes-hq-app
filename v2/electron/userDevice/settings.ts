// Adapted from Hermes Agent v1.1.0 (MIT), apps/desktop/electron/user-device/settings.ts.
// HQ changes: no Light variant, private atomic writes, and the gateway each answer was given for.
// Older per-agent Ask / Always settings are not answers to the first-use question.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { savedUserDeviceMode, type UserDeviceMode } from '../../vendor/hermes/user-device'

export interface UserDeviceSettings {
  agents: Record<string, UserDeviceMode>
  deviceId: string
  /** Saved gateway id to a digest of the address and account it named when the answers were given. */
  targets: Record<string, string>
}

export const USER_DEVICE_SETTINGS_FILE = 'user-device.json'

const mapping = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

function readRaw(file: string): Record<string, unknown> {
  try {
    return mapping(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {
    return {}
  }
}

/** A saved agent key is the JSON pair `[machine, profile]` userDeviceAgentKey writes. */
function isAgentKey(key: string): boolean {
  try {
    const parsed = JSON.parse(key)

    return (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed.every(part => typeof part === 'string' && part) &&
      JSON.stringify(parsed) === key
    )
  } catch {
    return false
  }
}

function readAgents(raw: unknown): Record<string, UserDeviceMode> {
  return Object.fromEntries(
    Object.entries(mapping(raw)).flatMap(([key, value]) => {
      const mode = savedUserDeviceMode(value)

      return isAgentKey(key) && mode ? [[key, mode]] : []
    })
  )
}

/** The saved settings, with a new device id when none is saved yet. Reading never writes. */
export function readUserDeviceSettings(file: string): UserDeviceSettings {
  const raw = readRaw(file)
  const saved = typeof raw.deviceId === 'string' && /^[a-z0-9-]{8,64}$/.test(raw.deviceId) ? raw.deviceId : ''

  return {
    agents: readAgents(raw.agents),
    deviceId: saved || crypto.randomUUID(),
    targets: Object.fromEntries(
      Object.entries(mapping(raw.targets)).filter((row): row is [string, string] => typeof row[1] === 'string')
    )
  }
}

/** Private to this account, and never half written: these answers decide who may run commands here. */
export function writeUserDeviceSettings(file: string, settings: UserDeviceSettings): void {
  const next = `${file}.${crypto.randomUUID()}`

  fs.mkdirSync(path.dirname(file), { mode: 0o700, recursive: true })

  try {
    fs.writeFileSync(next, JSON.stringify(settings, null, 2), { flag: 'wx', mode: 0o600 })
    fs.renameSync(next, file)
  } catch (error) {
    fs.rmSync(next, { force: true })
    throw error
  }
}
