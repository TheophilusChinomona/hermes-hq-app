import { randomUUID } from 'node:crypto'
import { GatewayConfigurationError } from '../vendor/hermes/node/gateway-client'
import { GatewayHttpError } from './gatewayHttp'
import type { TaskList } from '../src/shared/tasks'
import type { TaskSourceRow, TaskSourceSnapshot } from '../src/shared/combinedTasks'

// One read-only lease per gateway, not a TasksStore (no reminders, writes or
// socket ownership). Replace the lease supplier with the source broker later.
export type TaskSource = {
  id: string; name: string; incarnation: string; unsupported?: boolean
  current: () => boolean
  read: () => Promise<TaskList>
  open: (id: string) => Promise<void>
}
type Offer = { source: TaskSource; list?: TaskList }
export class CombinedTaskReads {
  private flights = new Map<string, { result: Promise<TaskList>; needed: Set<() => boolean> }>()
  private active = 0
  private queue: (() => void)[] = []
  private read(source: TaskSource, needed: () => boolean) {
    const key = JSON.stringify([source.id, source.incarnation, 'tasks:primary'])
    const prior = this.flights.get(key)
    if (prior) { prior.needed.add(needed); return prior.result }
    if (this.active >= 4 && this.queue.length >= 32) return Promise.reject(new Error('busy'))
    const waiters = new Set([needed])
    const result = new Promise<TaskList>((resolve, reject) => {
      const run = () => {
        this.active++
        Promise.resolve().then(() => {
          if (!source.current() || ![...waiters].some(check => check())) throw Error('unavailable')
          return source.read()
        }).then(resolve, reject).finally(() => {
          this.active--
          this.queue.shift()?.()
        })
      }
      if (this.active < 4) run()
      else this.queue.push(run)
    }).finally(() => { if (this.flights.get(key)?.result === result) this.flights.delete(key) })
    this.flights.set(key, { result, needed: waiters })
    return result
  }
  view(sources: () => TaskSource[]) {
    const offers = new Map<string, Offer>()
    let generation = 0
    const live = (offer: Offer) => offer.source.current() && sources().some(source =>
      source.id === offer.source.id && source.incarnation === offer.source.incarnation && source.current())
    const offered = (token: string) => {
      const offer = offers.get(token)
      if (!offer || !live(offer)) throw Error('Refresh Task sources before continuing.')
      return offer
    }
    return {
      clear: () => { generation++; offers.clear() },
      catalog: (): TaskSourceRow[] => {
        generation++
        offers.clear()
        const catalog = sources()
        const duplicates = new Map<string, number>()
        return catalog.map(source => {
          const token = randomUUID()
          offers.set(token, { source })
          const count = catalog.filter(row => row.name === source.name).length
          const index = (duplicates.get(source.name) ?? 0) + 1
          duplicates.set(source.name, index)
          return { token, id: source.id, name: source.name + (count > 1 ? ' ' + index : '') }
        })
      },
      read: async (token: string): Promise<TaskSourceSnapshot> => {
        const offer = offers.get(token), tick = generation
        if (!offer) throw Error('Refresh Task sources before continuing.')
        offer.list = undefined
        if (!live(offer)) return { state: 'unavailable' }
        try {
          if (offer.source.unsupported) return { state: 'unsupported' }
          const list = await this.read(offer.source, () => tick === generation && live(offer))
          if (tick !== generation || !live(offer)) return { state: 'unavailable' }
          if (list.offline) return { state: 'offline' }
          if (list.enabled === false) return { state: 'disabled' }
          offer.list = list
          return { state: 'online', list }
        } catch (error) {
          if (tick !== generation || !live(offer)) return { state: 'unavailable' }
          if (error instanceof GatewayConfigurationError) return { state: 'denied' }
          if (error instanceof GatewayHttpError) {
            if (error.status === 401 || error.status === 403) return { state: 'denied' }
            if (error.status === 404) return { state: 'addon' }
            if (error.status !== 0) return { state: 'unavailable' }
          }
          if (error instanceof Error && error.message === 'unavailable') return { state: 'unavailable' }
          return { state: error instanceof Error && error.message === 'busy' ? 'busy' : 'offline' }
        }
      },
      open: async (token: string, id: string, rev: number) => {
        const offer = offered(token), tick = generation
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !Number.isSafeInteger(rev) ||
            !offer.list?.tasks.some(task => task.id === id && task.rev === rev))
          throw Error('Refresh the task before opening it.')
        // Refresh the revision on the actual owner before opening its page.
        const list = await this.read(offer.source, () => tick === generation && live(offer)).catch(error => { offer.list = undefined; throw error })
        if (tick !== generation || !live(offer) || list.offline || list.enabled === false ||
            !list.tasks.some(task => task.id === id && task.rev === rev)) {
          offer.list = undefined
          throw Error('The task changed. Refresh before opening it.')
        }
        await offer.source.open(id)
      },
    }
  }
}
