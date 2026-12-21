import { createHash } from 'node:crypto'
import type { WebSocket } from 'ws'

// Minimal in-memory RFB server. Sends one solid teal frame, counts pointer
// events and never opens or drives a real computer.
export class TestDisplay {
  viewer = 'test-only-viewer'
  ticket = 'once'
  mode: 'sleep' | 'guest' | 'mac' = 'sleep'
  installed=true
  holder: 'agent' | 'human' = 'agent'
  viewerHash: string | null = null
  epoch = 0
  keys:{down:boolean;code:number}[]=[]
  clipboard = ""
  pointers = 0
  opened = 0
  get lease() {
    return { holder: this.holder, viewer_hash: this.viewerHash, epoch: this.epoch, since: 1 }
  }
  get status() {
    return {
      profile_key: 'test',
      installed:this.installed,
      supported: true,
      running: this.mode !== 'sleep',
      display: this.mode === 'guest' ? ':1' : this.mode === 'mac' ? 'This Mac' : null,
      geometry: '120x90',
      lease: this.lease,
    }
  }
  answer(method: string, p: Record<string, unknown>) {
    if (!p.profile) throw Error('Missing profile')
    if (method === 'display.status') return this.status
    if (method === 'display.start') {
      this.mode = 'guest'
      return this.status
    }
    if (method === 'display.stop') {
      this.mode = 'sleep'
      return this.status
    }
    if (method === 'display.thumbnail') return {}
    if (method === 'display.observe')
      return { ...this.status, viewer_id: this.viewer, ticket: this.ticket, path: '/api/display/ws' }
    const handBack = method === 'display.lease.release' && p.force === true && !('viewer_id' in p)
    if (!handBack && (p.viewer_id !== this.viewer || 'force' in p)) throw Error('Viewer mismatch')
    if (method === 'display.lease.acquire') {
      this.holder = 'human'
      this.viewerHash = createHash('sha256').update(this.viewer).digest('hex').slice(0, 12)
    }
    if (method === 'display.lease.release') {
      this.holder = 'agent'
      this.viewerHash = null
    }
    this.epoch++
    return { lease: this.lease }
  }
  connect(ws: WebSocket, url: string) {
    if (url !== '/api/display/ws?display_ticket=' + this.ticket) {
      ws.close()
      return
    }
    this.opened++
    ws.send(Buffer.from('RFB 003.008\n'))
    let stage = 0,
      painted = false
    ws.on('message', (bytes) => {
      const data = Buffer.from(bytes as Buffer)
      if (stage === 0) {
        stage++
        ws.send(Buffer.from([1, 1]))
        return
      }
      if (stage === 1) {
        stage++
        ws.send(Buffer.alloc(4))
        return
      }
      if (stage === 2) {
        stage++
        const init = Buffer.from([
          0, 120, 0, 90, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0, 0, 0, 0, 4, 84, 101, 115,
          116,
        ])
        ws.send(init)
        return
      }
      if(data[0]===4&&data.length===8)this.keys.push({down:data[1]===1,code:data.readUInt32BE(4)})
      if (data[0] === 6 && data.length >= 8) this.clipboard = data.subarray(8,8+data.readUInt32BE(4)).toString('latin1')
      if (data[0] === 5) this.pointers++
      if (data[0] === 3 && !painted) {
        painted = true
        const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 0, 0, 120, 0, 90, 0, 0, 0, 0])
        const pixels = Buffer.alloc(120 * 90 * 4, Buffer.from([20, 183, 160, 0]))
        ws.send(Buffer.concat([header, pixels]))
      }
    })
  }
}
