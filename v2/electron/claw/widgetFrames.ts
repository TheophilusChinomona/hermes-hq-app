import { randomUUID } from 'node:crypto'
import type { ClawFrameInput, ClawFrameResult } from '../../src/shared/clawTools'
import { record } from '../../src/shared/identity'
import type { HostOps } from './page'
import type { WidgetView } from './widget'

type Frame = { profile: string; view: WidgetView; count: number; asking: boolean }
const gone = 'This widget closed. Refresh the dashboard to open it again.'
const refused = 'Request unavailable or declined. Refresh the dashboard and try again.'
// Widgets drawn inside a dashboard page. Each has a random id. The renderer
// passes a widget's request with that id, never a gateway method or ticket.
export class WidgetFrames {
  private frames = new Map<string, Frame>()
  constructor(private host: HostOps) {}
  private close(id: string) {
    this.frames.get(id)?.view.close()
    this.frames.delete(id)
    this.host.unframe?.(id)
  }
  clear() {
    for (const id of [...this.frames.keys()]) this.close(id)
  }
  async open(profile: string, create: () => Promise<WidgetView>): Promise<ClawFrameResult> {
    if (!this.host.frame) throw Error(gone)
    for (const [id, frame] of this.frames) if (!frame.view.valid()) this.close(id)
    while (this.frames.size >= 32) this.close(this.frames.keys().next().value!)
    const id = randomUUID()
    const view = await create()
    this.frames.set(id, { profile, view, count: 0, asking: false })
    try {
      const url = await this.host.frame(view, id)
      if (!this.frames.has(id) || !view.valid()) throw Error(gone)
      return { frame: id, url }
    } catch (e) {
      this.close(id)
      throw e
    }
  }
  async run(q: Exclude<ClawFrameInput, { action: 'open' }>): Promise<ClawFrameResult> {
    const frame = typeof q.frame === 'string' ? this.frames.get(q.frame) : undefined
    if (!frame || frame.profile !== q.profile) {
      if (q.action === 'close') return {}
      throw Error(gone)
    }
    if (q.action === 'close') {
      this.close(q.frame)
      return {}
    }
    if (q.action !== 'ask' || typeof q.method !== 'string') throw Error(gone)
    let size
    try {
      size = JSON.stringify([q.method, q.params ?? null]).length
    } catch {
      return { ok: false }
    }
    if (size > 65536 || frame.count >= 12) return { ok: false }
    frame.count++
    try {
      const result = await frame.view.invoke(q.method, record(q.params), async (title, detail) => {
        if (frame.asking || !this.host.confirmWidget) throw Error(refused)
        frame.asking = true
        try {
          await this.host.confirmWidget(frame.view.title, title, detail)
        } finally {
          frame.asking = false
        }
      })
      return frame.view.valid() ? { ok: true, result: result ?? null } : { ok: false }
    } catch {
      return { ok: false }
    } finally {
      frame.count--
    }
  }
}
