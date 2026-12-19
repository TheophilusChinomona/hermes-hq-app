// Keep the limit across changes of chat and overlapping restore generations.
// Callers check whether the request is still current once a slot opens.
export class AttachmentQueue {
  private waiting: (() => void)[] = []

  constructor(private available: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.available) this.available--
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.available++
    }
  }
}
