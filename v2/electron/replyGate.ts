import { withheldTurn } from '../src/shared/chatPreview'
import { hiddenBody, displayText } from '../src/shared/displayContent'
import { displayMetadata } from '../src/shared/reactions'
import { record } from '../src/shared/identity'
import type { DesktopEvent } from '../src/shared/types'

type ChatEvent = Extract<DesktopEvent, { kind: 'chat' }>
type Verdict = 'shown' | 'withheld' | 'timeout' | undefined

// A turn delivered by another Bot (or by anything else using `bot:`) is only a
// candidate: its live answer can arrive in full although history withholds it.
// Its words wait here for the stored row. Every other turn passes straight on.
export class ReplyGate {
  private bots = new Set<string>()
  private words = new Map<string, ChatEvent[]>()
  private queues = new Map<string, ChatEvent[]>()
  private failed = new Map<string, ChatEvent>()
  constructor(
    private emit: (event: ChatEvent) => void,
    private read: (profile: string, sid: string) => Promise<Record<string, unknown>[]>,
    private delays = [0, 1000, 3000],
    private limit = 5000,
  ) {}

  pending(profile: string, sid: string, list: unknown) {
    if (!Array.isArray(list)) return
    for (const item of list.map(record))
      if (String(item.input_id).startsWith('bot:') && typeof item.admission_id === 'string')
        this.bots.add(JSON.stringify([profile, sid, item.admission_id]))
    while (this.bots.size > 512) this.bots.delete(this.bots.values().next().value!)
  }

  pass(event: ChatEvent) {
    const { profile, sid, type, payload: p } = event
    const chat = JSON.stringify([profile, sid])
    const queue = this.queues.get(chat)
    if (queue) { queue.push(event); return }
    if (type === 'session.info') this.pending(profile, sid, p.pending)
    const run = event.run || (typeof p.admission_id === 'string' ? p.admission_id : '')
    const candidate = !!run && this.bots.has(JSON.stringify([profile, sid, run])) ||
      String(record(p.persisted_turn).submission_id).startsWith('bot:')
    if (candidate && (type === 'message.delta' || type === 'message.interim')) {
      const held = this.words.get(chat) ?? []
      held.push(event)
      this.words.set(chat, held)
      return
    }
    if (type === 'message.start' || type === 'error') this.words.delete(chat)
    if (type === 'message.complete') {
      const words = this.words.get(chat) ?? []
      this.words.delete(chat)
      if (candidate && !hiddenBody(p) && displayText(p).trim()) {
        this.queues.set(chat, [])
        void this.check(chat, { ...event, run }, words)
        return
      }
    }
    this.emit(event)
  }

  private async verdict(event: ChatEvent): Promise<Verdict> {
    const saved = record(event.payload.persisted_turn)
    const row = typeof saved.final_assistant_row_id === 'number' ? saved.final_assistant_row_id : undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // Later events of this chat wait behind the read, so it must end.
      const rows = await Promise.race([this.read(event.profile, event.sid),
        new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), this.limit) })])
      if (!rows) return 'timeout'
      if (withheldTurn(rows, event.run, row)) return 'withheld'
      // Only a stored answer of this very turn proves it was not withheld. A
      // tool step is not an answer: the final row may still be on its way.
      return rows.some(stored => stored.role === 'assistant' && (row !== undefined ? stored.row_id === row
        : !(Array.isArray(stored.tool_calls) && stored.tool_calls.length) && !!displayText(stored).trim() &&
          (displayMetadata(stored.display_metadata).silence_admission_id === event.run ||
          typeof saved.user_row_id === 'number' && Number(stored.row_id) > saved.user_row_id)))
        ? 'shown' : undefined
    } catch { return undefined } finally { clearTimeout(timer) }
  }

  private async check(chat: string, event: ChatEvent, words: ChatEvent[]) {
    const queue = this.queues.get(chat)
    let verdict: Verdict
    for (const wait of this.delays) {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait))
      verdict = await this.verdict(event)
      // The connection was replaced: history will be read again from the start.
      if (this.queues.get(chat) !== queue) return
      if (verdict) break
    }
    this.queues.delete(chat)
    if (verdict === 'shown') {
      words.forEach(this.emit)
      this.emit({ ...event, payload: { ...event.payload, reply_check: 'shown' } })
    } else {
      if (verdict !== 'withheld') this.failed.set(JSON.stringify([event.profile, event.sid, event.run]), event)
      const { final_assistant_row_id: _final, ...turn } = record(event.payload.persisted_turn)
      this.emit({ ...event, payload: {
        text: '', content: '', status: event.payload.status, usage: event.payload.usage, persisted_turn: turn,
        ...(verdict === 'withheld' ? { display_kind: 'hidden' } : { reply_check: 'failed' }),
      } })
    }
    for (const next of queue!) this.pass(next)
  }

  /** The person's Try again. Nothing is shown unless stored history answers. */
  async retry(profile: string, sid: string, run: string) {
    const key = JSON.stringify([profile, sid, run])
    const event = this.failed.get(key)
    const verdict = event && await this.verdict(event)
    if (!event || !verdict || verdict === 'timeout') throw Error('Couldn’t check this reply.')
    this.failed.delete(key)
    this.emit({ kind: 'chat', profile, sid, run, type: 'reply.checked',
      payload: verdict === 'withheld' ? { withheld: true } : event.payload })
  }

  reset(profile: string) {
    for (const map of [this.words, this.queues])
      for (const key of map.keys()) if (JSON.parse(key)[0] === profile) map.delete(key)
  }
}
