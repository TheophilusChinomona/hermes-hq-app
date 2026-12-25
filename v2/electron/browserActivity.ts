import type WS from 'ws'
import { browserActivity, type BrowserActivity as Row } from '../src/shared/browserActivity'
import { record } from '../src/shared/identity'
import type { ConnectPlugin } from './pluginSocket'

const retry = [2000, 5000, 15_000, 60_000]

/** Follows the browser add-on's list while its window is connected. It only listens: it never joins a
 * browser, so a bot keeps control of its own page. */
export class BrowserActivity {
  private generation = 0
  private socket?: WS
  private timer?: ReturnType<typeof setTimeout>
  private watching = false
  private dormant = false
  private last = '[]'
  /** The windows with something on screen that shows it. */
  private readonly followers = new Set<unknown>()
  constructor(
    private dial: ConnectPlugin,
    /** The add-on's route on this gateway; undefined when it isn't installed. */
    private base: () => Promise<string | undefined>,
    private changed: (rows: Row[]) => void,
    private delays: readonly number[] = retry,
  ) {}
  watch(on: boolean, who: unknown = this) {
    if (on) this.followers.add(who)
    else this.followers.delete(who)
    // One window hiding its list leaves the feed open for another.
    const wanted = this.followers.size > 0
    if (wanted === this.watching) {
      // A reloaded window asks again and has lost what it was told.
      if (on) this.changed(JSON.parse(this.last) as Row[])
      // The add-on may have been installed since the last look.
      if (on && this.dormant) void this.connect(this.generation, 0)
      return
    }
    this.close()
    this.watching = wanted
    if (wanted) void this.connect(this.generation, 0)
  }
  /** The gateway is back. A separate window doesn't ask again by itself. */
  resume() {
    if (this.watching || !this.followers.size) return
    this.watching = true
    void this.connect(this.generation, 0)
  }
  close() {
    this.generation++
    this.watching = false
    this.dormant = false
    clearTimeout(this.timer)
    this.timer = undefined
    this.socket?.terminate()
    this.socket = undefined
    this.publish([])
  }
  private publish(rows: Row[]) {
    const next = JSON.stringify(rows)
    if (next === this.last) return
    this.last = next
    this.changed(rows)
  }
  private again(generation: number, attempt: number) {
    if (generation !== this.generation) return
    this.publish([])
    this.timer = setTimeout(
      () => void this.connect(generation, attempt + 1),
      this.delays[Math.min(attempt, this.delays.length - 1)],
    )
  }
  private async connect(generation: number, attempt: number) {
    let socket: WS
    this.dormant = false
    try {
      const base = await this.base()
      if (generation !== this.generation) return
      // Without the add-on there is nothing to follow until the list is shown again.
      if (!base) {
        this.dormant = true
        return
      }
      socket = await this.dial(base + '/activity', 256_000)
    } catch {
      return this.again(generation, attempt)
    }
    if (generation !== this.generation) return void socket.terminate()
    this.socket = socket
    let healthy = false
    const quiet = setTimeout(() => socket.terminate(), 45_000)
    socket.on('error', () => {})
    socket.once('close', () => {
      clearTimeout(quiet)
      if (generation !== this.generation || this.socket !== socket) return
      this.socket = undefined
      this.again(generation, healthy ? 0 : attempt)
    })
    socket.on('message', (raw) => {
      if (generation !== this.generation || this.socket !== socket) return
      quiet.refresh()
      try {
        const packet = record(JSON.parse(raw.toString()))
        if (packet.type === 'ping') return void (socket.readyState === 1 && socket.send('{"type":"pong"}'))
        const rows = browserActivity(packet)
        if (!rows) return
        healthy = true
        this.publish(rows)
      } catch {
        socket.terminate()
      }
    })
  }
}
