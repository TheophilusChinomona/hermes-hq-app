import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const updaterLogLimit = 64 * 1024

type ErrorDetail = {
  domain: string | null
  code: string | number | null
  message: string | null
  cause?: ErrorDetail
  underlyingError?: ErrorDetail
  NSUnderlyingError?: ErrorDetail
}
export type UpdaterFailure = {
  at: string
  version: string
  phase: 'checking' | 'downloading'
  error: ErrorDetail
}

// Feed addresses and file paths can hold private details. Keep no URL, stack, response body or
// arbitrary userInfo. Redact before truncating so a long URL cannot leak a prefix.
function redact(value: string) {
  const home = homedir()
  return value
    .replace(/[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi, '[url]')
    .split(home.length > 1 ? home : '\0').join('[home]')
    .replace(/\/(?:Users|home)\/[^\s"'<>]+/g, '[home]')
    .replace(/[a-z]:[\\/]Users[\\/][^\s"'<>]+/gi, '[home]')
    .replace(/~\/[^\s"'<>]+/g, '[home]')
    .slice(0, 4096)
}

function detail(value: unknown, fallback?: string, depth = 0, seen = new Set<unknown>(), budget = { left: 8192 }): ErrorDetail {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const text = (value: unknown) => {
    if (typeof value !== 'string') return null
    const result = redact(value).slice(0, budget.left)
    budget.left -= result.length
    return result
  }
  const result: ErrorDetail = {
    domain: text(source.domain),
    code: typeof source.code === 'number' && Number.isFinite(source.code) ? source.code : text(source.code),
    message: text(source.message) ?? text(typeof value === 'string' ? value : fallback),
  }
  if (depth >= 3 || seen.has(value)) return result
  seen.add(value)
  // Electron 44's native bridge exposes only message/code/domain, not NSError
  // userInfo. Retain a bounded underlying error if a thrown JS error provides it.
  const info = source.userInfo && typeof source.userInfo === 'object'
    ? source.userInfo as Record<string, unknown> : {}
  for (const key of ['cause', 'underlyingError', 'NSUnderlyingError'] as const) {
    const child = source[key] ?? (key === 'NSUnderlyingError' ? info[key] : undefined)
    if (child != null && !seen.has(child)) result[key] = detail(child, undefined, depth + 1, new Set(seen), budget)
  }
  return result
}

export function updaterFailure(
  version: string,
  phase: UpdaterFailure['phase'],
  error: unknown,
  message?: string,
  at = new Date(),
): UpdaterFailure {
  return { at: at.toISOString(), version: redact(version).slice(0, 128), phase, error: detail(error, message) }
}

// Failures are rare; a synchronous, bounded write keeps the diagnostic ahead of
// the dialog (and process exit). No network or renderer access to this log.
export function writeUpdaterFailure(directory: string, record: UpdaterFailure) {
  try {
    mkdirSync(directory, { recursive: true })
    const file = join(directory, 'updater-errors.jsonl')
    const line = JSON.stringify(record) + '\n'
    if (Buffer.byteLength(line) > updaterLogLimit) return
    let previous = ''
    try {
      if (statSync(file).size <= updaterLogLimit) previous = readFileSync(file, 'utf8')
    } catch { /* First failure in this installation. */ }
    const lines = (previous + line).split('\n')
    let bytes = Buffer.byteLength(previous + line)
    while (bytes > updaterLogLimit && lines.length > 1) bytes -= Buffer.byteLength(lines.shift()!) + 1
    writeFileSync(file, lines.join('\n'), { mode: 0o600 })
    chmodSync(file, 0o600)
  } catch {
    // Disk/permission failures must not break recovery or expose raw errors.
  }
}
