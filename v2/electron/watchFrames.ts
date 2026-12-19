import type { WatchFrame } from '../src/shared/watch'

type View = { type: 'view'; width: number; height: number; scale: number }
type Ack = { type: 'ack'; seq: number }

// The v3 protocol is credit based. Keep at most one sequence number (no
// image) while hidden. Occasional credit lets older peers without separate
// heartbeats remain live. State, lease updates and pings bypass this gate.
export class WatchFrames {
  private visible = true
  private pending?: number
  private view?: View
  private timer?: ReturnType<typeof setTimeout>

  constructor(private send: (packet: Ack | View) => void) {}

  resize(view: View) {
    this.view = view
    if (this.visible) this.send(view)
  }

  visibility(visible: boolean) {
    if (this.visible === visible) return
    this.visible = visible
    if (!visible) return this.wait()
    this.release()
    if (this.view) this.send(this.view)
  }

  receive(frame: WatchFrame) {
    this.pending = frame.seq
    if (!this.visible) this.wait()
    return this.visible
  }

  decoded(seq: number) {
    if (this.visible && this.pending === seq) this.release()
  }

  private wait() {
    if (this.timer || this.pending === undefined) return
    this.timer = setTimeout(() => this.release(), 10000)
  }

  release() {
    this.closeTimer()
    if (this.pending !== undefined) this.send({ type: 'ack', seq: this.pending })
    this.pending = undefined
  }

  private closeTimer() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  close() {
    this.closeTimer()
    this.pending = undefined
  }
}
