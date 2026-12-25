// When a file drag held over a row springs it open. The same rules and pause as the iPad.
export const springDelay = 700

export class SpringHold {
  key?: string
  private since = 0
  private opened?: string
  /** The drag is over `key` now. True when that is a different row than before. */
  over(key: string | undefined, now: number) {
    if (key === this.key) return false
    this.key = key
    this.since = key === undefined ? 0 : now
    if (key !== this.opened) this.opened = undefined
    return true
  }
  /** The row to open now, once per visit. */
  due(now: number) {
    return this.key !== undefined && this.key !== this.opened && now - this.since >= springDelay - 1
      ? this.key
      : undefined
  }
  didOpen(key: string) {
    this.opened = key
  }
  reset() {
    this.key = this.opened = undefined
    this.since = 0
  }
}
