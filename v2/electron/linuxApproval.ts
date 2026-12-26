import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

export type PolkitRunOptions = {
  timeout: number
  env: NodeJS.ProcessEnv
  killSignal: NodeJS.Signals
}

export type PolkitRunError = {
  code?: unknown
  signal?: unknown
  killed?: boolean
}

export type PolkitRun = (
  file: string,
  args: readonly string[],
  options: PolkitRunOptions,
  done: (error: PolkitRunError | null) => void,
) => void

export type PolkitPrograms = {
  pkexec: string
  harmless: string
}

export type PolkitOptions = {
  timeout?: number
  programs?: PolkitPrograms
  exists?: (path: string) => boolean
}

export type PolkitFailure = 'cancelled' | 'unavailable'

export class LinuxApprovalError extends Error {
  constructor(readonly outcome: PolkitFailure) {
    super(outcome === 'cancelled' ? 'Device approval cancelled.' : 'Unlock isn’t available.')
    this.name = 'LinuxApprovalError'
  }
}

export function polkitScope(scope: string): scope is 'reveal' | 'vault' {
  return scope === 'reveal' || scope === 'vault'
}

/** Fixed, absolute, root-owned programs. No shell and no user-supplied arguments. */
export function polkitPrograms(exists: (path: string) => boolean = existsSync): PolkitPrograms {
  const pkexec = ['/usr/bin/pkexec', '/bin/pkexec'].find((path) => exists(path)) ?? '/usr/bin/pkexec'
  const harmless =
    ['/usr/bin/true', '/bin/true'].find((path) => exists(path)) ?? '/usr/bin/true'
  return { pkexec, harmless }
}

const launch: PolkitRun = (file, args, options, done) => {
  execFile(
    file,
    [...args],
    { timeout: options.timeout, env: options.env, killSignal: options.killSignal, windowsHide: true },
    (error) => done(error ? { code: error.code, signal: error.signal, killed: error.killed } : null),
  )
}

/**
 * Ask the system for authentication through pkexec's stock action. With
 * --disable-internal-agent, a missing polkit agent fails instead of falling
 * back to a terminal prompt. Every result other than a clean exit is refused.
 */
export function approveWithPolkit(
  scope: 'reveal' | 'vault',
  run: PolkitRun = launch,
  options: PolkitOptions = {},
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (!polkitScope(scope)) return reject(new LinuxApprovalError('unavailable'))
    const timeout = options.timeout ?? 90_000
    const programs = options.programs ?? polkitPrograms(options.exists)
    let settled = false
    let timer: NodeJS.Timeout | undefined

    const finish = (error?: PolkitRunError | null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (!error) return resolve()
      const outcome: PolkitFailure = error.code === 126 ? 'cancelled' : 'unavailable'
      reject(new LinuxApprovalError(outcome))
    }

    // The child process also has this timeout; this timer keeps a runner that
    // never calls back from leaving the prompt pending forever.
    timer = setTimeout(() => finish({ code: 'ETIMEDOUT' }), timeout)
    try {
      run(
        programs.pkexec,
        ['--disable-internal-agent', programs.harmless],
        { timeout, env: { PATH: '/usr/bin:/bin' }, killSignal: 'SIGKILL' },
        finish,
      )
    } catch {
      finish({ code: 'EINVAL' })
    }
  })
}
