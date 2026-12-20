import type { ConnectPlugin } from './pluginSocket'
import type WS from 'ws'

const retryDelays = [500, 1500, 4000, 10000]

export class BoardEvents {
  private generation = 0
  private active?: WS
  private timer?: ReturnType<typeof setTimeout>
  private retry?: ReturnType<typeof setTimeout>
  constructor(
    private connect: ConnectPlugin<{ board: string }>,
    private changed: (board: string) => void,
  ) {}
  // The chat shelf can span several boards. Do not replace the Kanban page's own subscription.
  private cards = new Map<string, BoardEvents>()
  async watchCards(boards: string[]) {
    if (!Array.isArray(boards)) throw Error('Choose available boards.')
    // Bound sockets even for a large installation. The periodic read still covers every board.
    const wanted = new Set(boards.slice(0, 8))
    for (const [slug, events] of this.cards) {
      if (wanted.has(slug)) continue
      events.close()
      this.cards.delete(slug)
    }
    for (const slug of wanted) {
      if (this.cards.has(slug)) continue
      const events = new BoardEvents(this.connect, this.changed)
      this.cards.set(slug, events)
      void events.watch(slug).catch(() => {})
    }
  }
  close() {
    for (const events of this.cards.values()) events.close()
    this.cards.clear()
    this.closeBoard()
  }
  private closeBoard() {
    this.generation++
    clearTimeout(this.timer)
    this.timer = undefined
    clearTimeout(this.retry)
    this.retry = undefined
    this.active?.terminate()
    this.active = undefined
  }
  async watch(board?: string) {
    this.closeBoard()
    if (!board) return
    if (typeof board !== 'string' || !/^([a-z0-9][a-z0-9_-]{0,63})$/.test(board))
      throw Error('Choose an available board.')
    await this.subscribe(board, this.generation, 0)
  }
  private reconnect(board: string, generation: number, attempt: number) {
    // Missing plugins can reject every ticket. Bound automatic retries and
    // leave polling in place until wake, reconnect or an explicit refresh.
    if (generation !== this.generation || attempt >= retryDelays.length) return
    this.retry = setTimeout(() => {
      this.retry = undefined
      if (generation === this.generation)
        void this.subscribe(board, generation, attempt + 1).catch(() => {})
    }, retryDelays[attempt])
  }
  private async subscribe(board: string, generation: number, attempt: number) {
    let socket: WS
    try {
      socket = await this.connect('/api/plugins/kanban/events', 1024 * 1024, { board })
    } catch (error) {
      this.reconnect(board, generation, attempt)
      throw error
    }
    if (generation !== this.generation) {
      socket.terminate()
      return
    }
    this.active = socket
    let opened: number | undefined
    let received = false
    const ready = () => {
      if (generation !== this.generation || this.active !== socket) return
      opened = Date.now()
      if (attempt) this.changed(board)
    }
    socket.once('close', () => {
      if (generation !== this.generation || this.active !== socket) return
      this.active = undefined
      const healthy = received || (opened !== undefined && Date.now() - opened >= 30000)
      this.reconnect(board, generation, healthy ? 0 : attempt)
    })
    if (socket.readyState === 1) ready()
    else socket.once('open', ready)
    socket.on('message', (data, binary) => {
      if (binary || generation !== this.generation || this.active !== socket || this.timer) return
      try {
        const packet = JSON.parse(data.toString())
        if (!Array.isArray(packet?.events) || !packet.events.length) return
      } catch {
        return
      }
      received = true
      this.timer = setTimeout(() => {
        this.timer = undefined
        if (generation === this.generation) this.changed(board)
      }, 250)
    })
  }
}
