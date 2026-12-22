import { errorText } from '../shared/identity'

// Only display reads use this scheduler. Events, approvals and user commands
// continue through their existing channels while the chat is covered.
export const activeDelay = 15_000
export const idleDelay = 60_000
export const tailDelay = 10_000

export const unsupported = (e: unknown) =>
  /method not found|unknown method|-32601|not supported|isn['’]t available for this openclaw chat/i.test(errorText(e))

export function watchActivity<T>(
  visible: () => boolean,
  load: () => Promise<T>,
  publish: (value: T) => number | undefined,
  failed: (error: unknown) => boolean,
  openingDelay = 0,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let loading = false
  let queued = false
  let failures = 0
  let trailing = false
  let retryAfter = 0
  const current = () => !stopped && visible()
  function schedule(delay: number) {
    clearTimeout(timer)
    timer = setTimeout(read, delay)
  }
  async function read() {
    if (!current()) return
    if (loading) {
      queued = true
      return
    }
    loading = true
    retryAfter = 0
    queued = false
    try {
      const value = await load()
      if (!current()) return
      failures = 0
      // Coalesce one stale read. Continuous events must not prevent any
      // progress, even if they arrive faster than the gateway can reply.
      const next = queued && !trailing ? 0 : publish(value)
      trailing = queued
      if (queued && next !== 0) { schedule(500); return }
      if (next !== undefined) schedule(next)
    } catch (error) {
      if (!current()) return
      if (!failed(error)) stopped = true
      else {
        retryAfter = Date.now() + activeDelay
        schedule(Math.min(120_000, activeDelay * 2 ** failures++))
      }
    } finally {
      loading = false
    }
  }
  if (openingDelay) schedule(openingDelay)
  else void read()
  return {
    refresh() {
      if (!current() || Date.now() < retryAfter) return
      clearTimeout(timer)
      void read()
    },
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
