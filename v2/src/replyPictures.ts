import { AttachmentQueue } from './shared/attachmentQueue'

type Picture = { url: string; width: number; height: number }

// These are ASCII data URLs. Bound encoded bytes independently of the
// transcript and of the images still on screen. Never retain decoded bitmaps.
export class ReplyPictures {
  private ready = new Map<string, Picture>()
  private pending = new Map<string, {
    request: Promise<Picture | undefined>
    readers: (() => boolean)[]
  }>()
  private queue = new AttachmentQueue(2)
  private bytes = 0
  private epoch = 0
  private listeners = new Set<() => void>()

  constructor(private budget = 32 * 1024 * 1024) {}

  snapshot = () => this.epoch
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }

  clear() {
    this.epoch++
    this.pending.clear()
    this.ready.clear()
    this.bytes = 0
    for (const notify of this.listeners) notify()
  }

  peek(key: string) {
    return this.ready.get(key)
  }

  read(key: string, epoch: number, load: () => Promise<Picture | undefined>, interested = () => true) {
    if (epoch !== this.epoch) return Promise.resolve(undefined)
    const cached = this.ready.get(key)
    if (cached) {
      this.ready.delete(key)
      this.ready.set(key, cached)
      return Promise.resolve(cached)
    }
    const pending = this.pending.get(key)
    if (pending) {
      pending.readers.push(interested)
      return pending.request
    }
    // A virtualized row may remount before its turn. Only drop queued work
    // if every observer has gone away, including those joining mid-wait.
    const readers = [interested]
    const request = this.queue.run(async () => {
      if (epoch !== this.epoch || !readers.some(active => active())) return
      const picture = await load()
      if (epoch !== this.epoch || !picture) return
      if (picture.url.length <= this.budget) {
        this.ready.set(key, picture)
        this.bytes += picture.url.length
        while (this.ready.size > 24 || this.bytes > this.budget) {
          const oldest = this.ready.keys().next().value!
          this.bytes -= this.ready.get(oldest)!.url.length
          this.ready.delete(oldest)
        }
      }
      return picture
    }).catch(() => undefined).finally(() => {
      if (this.pending.get(key)?.request === request) this.pending.delete(key)
    })
    this.pending.set(key, { readers, request })
    return request
  }
}

export const replyPictures = new ReplyPictures()
