import type { ScreenPacket } from '../shared/types'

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
  send(data: Uint8Array) {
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
    if (this.transport) this.transport.close()
    else void window.hq.call('screenClose', { id: this.id }).catch(() => {})
    queueMicrotask(() => this.onclose(new CloseEvent('close', { code: 1000, wasClean: true })))
  }
}
