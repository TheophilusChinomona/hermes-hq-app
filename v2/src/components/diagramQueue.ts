import type { DiagramColors } from '../shared/diagram'

type Result = (url: string) => void
type Job = {
  id: string
  source: string
  colors: DiagramColors
  listeners: Set<Result>
  worker?: Worker
  timer?: ReturnType<typeof setTimeout>
  ready?: boolean
}

// One queue per renderer. Jobs with the same content and exact palette
// share a slot, including while waiting for a streaming reply to settle.
export class DiagramQueue {
  private jobs = new Map<string, Job>()
  private results = new Map<string, string>()
  private running = 0
  private draining = false
  private idle = new Map<Worker, ReturnType<typeof setTimeout>>()

  constructor(
    private create = () => new Worker(new URL('./diagram.worker.ts', import.meta.url), { type: 'module' }),
  ) {}

  request(id: string, source: string, colors: DiagramColors, listener: Result) {
    const cached = this.results.get(id)
    if (cached) {
      listener(cached)
      return
    }
    let job = this.jobs.get(id)
    if (!job) {
      const pending: Job = { id, source, colors, listeners: new Set() }
      this.jobs.set(id, pending)
      pending.timer = setTimeout(() => {
        pending.ready = true
        this.drain()
      }, 140)
      job = pending
    }
    job.listeners.add(listener)
    return () => {
      job.listeners.delete(listener)
      if (!job.listeners.size) this.finish(job, '')
    }
  }

  invalidate(id: string) {
    this.results.delete(id)
  }

  private drain() {
    if (this.draining) return
    this.draining = true
    try {
      this.startReady()
    } finally {
      this.draining = false
    }
  }

  private startReady() {
    for (const job of this.jobs.values()) {
      if (this.running >= 2) break
      if (!job.ready || job.worker) continue
      try {
        const worker = this.idle.keys().next().value ?? this.create()
        clearTimeout(this.idle.get(worker))
        this.idle.delete(worker)
        job.worker = worker
        this.running++
        job.timer = setTimeout(() => this.finish(job, ''), 10000)
        worker.onmessage = (event) => this.finish(job, event.data)
        worker.onerror = (event) => {
          event.preventDefault()
          this.finish(job, '')
        }
        worker.onmessageerror = () => this.finish(job, '')
        worker.postMessage({ source: job.source, colors: job.colors })
      } catch {
        this.finish(job, '')
      }
    }
  }

  private finish(job: Job, svg: string) {
    if (this.jobs.get(job.id) !== job) return
    this.jobs.delete(job.id)
    clearTimeout(job.timer)
    let url = ''
    if (typeof svg === 'string' && svg) {
      try {
        url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
      } catch {
        // Malformed Unicode must not strand the other diagrams.
      }
    }
    const worker = job.worker
    if (worker) {
      this.running--
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      if (!url) worker.terminate()
      else
        this.idle.set(
          worker,
          setTimeout(() => {
            this.idle.delete(worker)
            worker.terminate()
          }, 5000),
        )
    }
    if (url) {
      if (this.results.size >= 20) this.results.delete(this.results.keys().next().value!)
      this.results.set(job.id, url)
    }
    for (const listener of job.listeners) listener(url)
    this.drain()
  }
}
