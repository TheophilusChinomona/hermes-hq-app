import { AsyncLocalStorage } from 'node:async_hooks'
import type { TransferEvent } from '../src/shared/types'

const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export const transferId = (value: unknown) =>
  typeof value === 'string' && id.test(value) ? value : undefined

type Running = { signal: AbortSignal; progress: (received: number, total?: number) => void }
const running = new AsyncLocalStorage<Running>()
/** The download the current request belongs to, when the window asked to follow it. */
export const currentTransfer = () => running.getStore()

export const cancelled = 'Cancelled'
const stalled = 'The gateway stopped sending this file. Try again.'

// One window follows its own downloads. A long file may take as long as it needs while
// bytes keep arriving, and stops when they don't or when the person cancels it.
export class Transfers {
  private active = new Map<string, AbortController>()
  constructor(
    private quiet = 90_000,
    private every = 100,
  ) {}

  async run<T>(id: string, tell: (event: TransferEvent) => void, work: () => T | Promise<T>): Promise<T> {
    if (this.active.has(id)) throw Error('This download is already running.')
    const controller = new AbortController()
    this.active.set(id, controller)
    let timer: ReturnType<typeof setTimeout> | undefined
    let later: ReturnType<typeof setTimeout> | undefined
    let told = 0
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => controller.abort(Error(stalled)), this.quiet)
      timer.unref?.()
    }
    const progress = (received: number, total?: number) => {
      wait()
      clearTimeout(later)
      const say = () => {
        told = Date.now()
        tell({ kind: 'transfer', id, received, ...(total ? { total } : {}) })
      }
      // The latest amount always gets through, even when the next piece is slow to come.
      const early = told + this.every - Date.now()
      if (received && received !== total && early > 0) later = setTimeout(say, early)
      else say()
    }
    try {
      return await running.run({ signal: controller.signal, progress }, async () => work())
    } catch (error) {
      // The network layer reports an abort in its own words. Say why it stopped.
      throw controller.signal.aborted ? controller.signal.reason : error
    } finally {
      clearTimeout(timer)
      clearTimeout(later)
      this.active.delete(id)
    }
  }
  cancel(id: unknown) {
    const controller = typeof id === 'string' ? this.active.get(id) : undefined
    if (!controller || controller.signal.aborted) return false
    controller.abort(Error(cancelled))
    return true
  }
}
