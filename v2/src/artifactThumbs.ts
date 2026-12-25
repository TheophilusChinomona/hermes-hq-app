import type { ArtifactRef, ArtifactThumbnail } from './shared/artifacts'

type Job = { key: string; ref: ArtifactRef; wanted: Set<object>; done: (value?: ArtifactThumbnail) => void }
type Read = (ref: ArtifactRef) => Promise<ArtifactThumbnail | undefined>

// Four reads at a time, newest row first. A row that scrolls away before its
// turn is dropped, and what was read stays in memory for the next visit.
export class ThumbQueue {
  private cache = new Map<string, ArtifactThumbnail | null>()
  private bytes = 0
  private jobs = new Map<
    string,
    { job: Job; promise: Promise<ArtifactThumbnail | undefined>; started?: boolean }
  >()
  private running = 0
  private epoch = 0
  constructor(
    private read: Read,
    private width = 4,
    private limit = 32 * 1024 * 1024,
  ) {}

  /** Undefined: not read yet. Null: there is no picture for this file. */
  peek(key: string) {
    return this.cache.get(key)
  }
  clear() {
    this.epoch++
    this.cache.clear()
    this.bytes = 0
  }
  want(key: string, ref: ArtifactRef, owner: object) {
    let entry = this.jobs.get(key)
    if (!entry) {
      let done!: Job['done']
      const promise = new Promise<ArtifactThumbnail | undefined>((resolve) => {
        done = resolve
      })
      entry = { job: { key, ref, wanted: new Set(), done }, promise }
      this.jobs.set(key, entry)
    }
    entry.job.wanted.add(owner)
    queueMicrotask(() => this.next())
    return entry.promise
  }
  drop(key: string, owner: object) {
    const entry = this.jobs.get(key)
    if (!entry) return
    entry.job.wanted.delete(owner)
    if (entry.started || entry.job.wanted.size) return
    this.jobs.delete(key)
    entry.job.done()
  }
  private next() {
    while (this.running < this.width) {
      const entry = [...this.jobs.values()].findLast((row) => !row.started)
      if (!entry) return
      const { job } = entry
      const { epoch } = this
      entry.started = true
      this.running++
      void this.read(job.ref)
        .catch(() => undefined)
        .then((value) => {
          if (epoch === this.epoch) this.keep(job.key, value)
          this.running--
          this.jobs.delete(job.key)
          job.done(value)
          this.next()
        })
    }
  }
  private keep(key: string, value?: ArtifactThumbnail) {
    // A file that comes back is drawn again the next time its row shows.
    if (value?.type === 'missing') return
    this.cache.set(key, value ?? null)
    this.bytes += value?.data.length ?? 0
    while (this.bytes > this.limit && this.cache.size > 1) {
      const oldest = this.cache.keys().next().value!
      this.bytes -= this.cache.get(oldest)?.data.length ?? 0
      this.cache.delete(oldest)
    }
  }
}

export const artifactThumbs = new ThumbQueue((ref) => window.hq.call('artifactThumbnail', ref))
