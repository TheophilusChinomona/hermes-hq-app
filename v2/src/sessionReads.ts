import type { HostInfo } from './shared/types'

// A gateway can sign in to a different account with the same Bot IDs.
export function gatewayScope(host?: HostInfo, tab?: string) {
  return JSON.stringify([
    tab,
    host?.gatewayId,
    host?.engine,
    host?.favoriteAccountDigest,
    host?.account?.provider,
    host?.account?.user,
    !!host?.readOnly,
  ])
}

export type ProfileResults<T> = { results: Map<string, T>; failures: string[] }

// IPC calls already in flight may still resolve. Stop taking work immediately
// and never publish from a superseded generation, including its final flush.
export async function collect<T>(
  profiles: string[],
  request: (profile: string) => Promise<T>,
  signal?: AbortSignal,
  publish?: (value: ProfileResults<T>, done: boolean) => void,
) {
  const results = new Map<string, T>()
  const failures: string[] = []
  let cursor = 0
  let frame: number | undefined
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  signal?.addEventListener('abort', cancel, { once: true })
  async function work() {
    while (!signal?.aborted && cursor < profiles.length) {
      const profile = profiles[cursor++]
      try {
        const value = await request(profile)
        if (signal?.aborted) return
        results.set(profile, value)
      } catch {
        if (signal?.aborted) return
        failures.push(profile)
      }
      if (publish && frame === undefined)
        frame = requestAnimationFrame(() => {
          frame = undefined
          if (!signal?.aborted) publish({ results: new Map(results), failures: [...failures] }, false)
        })
    }
  }
  try {
    await Promise.all([work(), work(), work()])
  } finally {
    cancel()
    signal?.removeEventListener('abort', cancel)
  }
  const value = { results, failures }
  if (!signal?.aborted) publish?.(value, true)
  return value
}
