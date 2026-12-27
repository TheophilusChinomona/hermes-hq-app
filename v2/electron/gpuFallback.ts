import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The marker in the data folder that keeps HQ Bot without hardware acceleration. */
export function softwareRenderingPath(root: string): string {
  return join(root, 'software-rendering')
}

export function hardwareAccelerationEnabled(root: string): boolean {
  return !existsSync(softwareRenderingPath(root))
}

export function chooseSoftwareRendering(root: string): void {
  const file = softwareRenderingPath(root)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, '1', { mode: 0o600 })
}

type Gone = { type?: string; reason?: string }

/** Marks a launch that is itself the retry after a GPU process that could not start. */
export const gpuRetrySwitch = 'hq-gpu-retry'

/** A retry that fails this soon did not help; later failures are a new problem. */
const retryWindowMs = 60_000

export type GpuRecovery = 'restart' | 'software' | 'none'

/**
 * Chromium tries every GPU fallback mode and then aborts the whole app with
 * "GPU process isn't usable. Goodbye." when its GPU process cannot start. The
 * usual cause passes with a restart, for example Chromium's zygote process
 * having been killed, so restart as is first. Only when that restart fails
 * right away too is hardware acceleration worth turning off. Linux only: the
 * restart is a hard stop, and it has not been tried on a Mac or Windows.
 */
export function gpuRecovery(
  ended: Gone,
  options: { platform: NodeJS.Platform; hardwareEnabled: boolean; retried: boolean; uptimeMs: number; handled: boolean },
): GpuRecovery {
  if (options.platform !== 'linux') return 'none'
  if (options.handled || ended.type !== 'GPU' || ended.reason !== 'launch-failed') return 'none'
  if (!options.retried || options.uptimeMs >= retryWindowMs) return 'restart'
  return options.hardwareEnabled ? 'software' : 'none'
}
