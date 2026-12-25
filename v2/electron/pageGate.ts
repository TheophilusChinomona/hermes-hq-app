/** What untrusted page code may ask of the app: only right after the person did something, and only until they say stop. */
export class PageGate {
  private touched = 0
  private asked = -Infinity
  quiet = false
  constructor(private now: () => number = Date.now) {}
  input(type: string) {
    if (['mouseDown', 'mouseUp', 'gestureTap', 'keyDown', 'rawKeyDown'].includes(type))
      this.touched = this.now()
  }
  /** One click or key allows one action. */
  use(within = 5000) {
    if (!this.touched || this.now() - this.touched > within) return false
    this.touched = 0
    return true
  }
  /** A question soon after another offers to stop them. */
  get repeated() {
    return this.now() - this.asked < 10_000
  }
  answered(stop: boolean) {
    this.asked = this.now()
    // The click that led here is spent.
    this.touched = 0
    this.quiet ||= stop
  }
  /** Only a reload the person chose lets the page ask again. */
  restarted() {
    this.quiet = false
    this.asked = -Infinity
  }
}
