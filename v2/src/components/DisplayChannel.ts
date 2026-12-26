import { viewerVisibility } from './viewerVisibility'
import type { ScreenPacket } from '../shared/types'

function closeEvent(): CloseEvent {
  if (typeof CloseEvent === 'function') return new CloseEvent('close', { code: 1000, wasClean: true })
  return Object.assign(new Event('close'), { code: 1000, wasClean: true, reason: '' }) as unknown as CloseEvent
}

// noVNC accepts a WebSocket-compatible data channel. IPC keeps the display
// grant in Electron and lets the chat renderer retain connect-src 'none'.
export class DisplayChannel {
  constructor(private transport?: { send: (data: ArrayBuffer) => void; close: () => void }) {}
  id = crypto.randomUUID()
  protocol = ''
  binaryType = 'arraybuffer'
  readyState = 0
  onopen = () => {}
  onclose = (_event: CloseEvent) => {}
  onerror = () => {}
  onmessage = (_event: MessageEvent) => {}
  private paused = false
  private region?: Uint8Array
  private continuous = false
  private stopWatching?: () => void

  // noVNC flushes FramebufferUpdateRequest (3) and EnableContinuousUpdates
  // (150) separately. Apply backpressure at the request boundary. RFB replies
  // can be fragments or deltas, so dropping *any* inbound bytes corrupts it.
  connected() {
    if (this.readyState !== 1 || this.stopWatching) return
    this.stopWatching = viewerVisibility((visible) => {
      this.paused = !visible
      if (!this.region) return
      if (visible)
        this.write(this.region) // full, non-incremental refresh
      else if (this.continuous) this.disableContinuous()
    })
  }
  private disableContinuous() {
    // Only use the extension after negotiation. EndOfContinuousUpdates makes
    // noVNC switch back to incremental requests after the next full frame.
    this.continuous = false
    this.write(Uint8Array.of(150, 0, 0, 0, 0, 0, 0, 0, 0, 0))
  }
  send(data: Uint8Array) {
    if (this.readyState !== 1) return
    if (data.length === 10 && (data[0] === 3 || data[0] === 150) && data[1] <= 1) {
      this.region ??= new Uint8Array(10)
      this.region.set(data)
      this.region[0] = 3
      this.region[1] = 0
      if (data[0] === 150) this.continuous = data[1] === 1
      if (this.paused) {
        if (this.continuous) this.disableContinuous()
        if (data[0] === 3 || data[1] === 1) return
      }
    }
    this.write(data)
  }
  private write(data: Uint8Array) {
    if (this.readyState !== 1) return
    const buffer = new Uint8Array(data).buffer
    if (this.transport) this.transport.send(buffer)
    else window.hq.screenSend(this.id, buffer)
  }
  receive(packet: ScreenPacket) {
    if (this.readyState === 3 || this.id !== packet.id) return
    if (packet.kind === 'open') {
      this.readyState = 1
      this.onopen()
    }
    if (packet.kind === 'data' && this.readyState === 1)
      this.onmessage(new MessageEvent('message', { data: packet.data }))
    if (packet.kind === 'close') this.close()
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.stopWatching?.()
    if (this.transport) this.transport.close()
    else void window.hq.call('screenClose', { id: this.id }).catch(() => {})
    queueMicrotask(() => this.onclose(closeEvent()))
  }
}
