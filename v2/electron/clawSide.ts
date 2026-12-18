import { randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import {
  sideLimit,
  selectionLimit,
  type SideRequest,
  type SideState,
  type SideTurn,
} from '../src/shared/clawSide'
import { maskSecrets } from '../src/shared/maskSecrets'

type Wire = {
  request: (
    method: string,
    args: Record<string, unknown>,
    timeout: number,
  ) => Promise<Record<string, unknown>>
  supports: (method: string) => boolean
  write: boolean
  read: boolean
  current: () => boolean
}
const unavailable = 'This OpenClaw gateway does not offer Side Chat for the selected account.'
const busy = 'Wait for the current side question to finish, then retry.'
const delivered = (value: unknown) => maskSecrets(string(value).trim()).slice(0, 64000)
const sideDate = (raw: unknown) => {
  const n = typeof raw === 'number' ? raw : Date.parse(string(raw))
  return Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : undefined
}

// Failed turns never reach the server. Keep them and quoted text only for this connection.
export class ClawSideChats {
  private entries = new Map<string, SideState>()
  private pending = new Map<string, Promise<SideState>>()
  run(q: SideRequest, wire: Wire) {
    const key = JSON.stringify([q.profile, q.sid])
    const pending = this.pending.get(key)
    if (pending) {
      if (q.action === 'history') return pending
      throw Error(busy)
    }
    const request = this.perform(q, wire, key).finally(() => this.pending.delete(key))
    this.pending.set(key, request)
    return request
  }
  private async perform(q: SideRequest, wire: Wire, key: string): Promise<SideState> {
    if (!wire.read) throw Error(unavailable)
    const previous = this.entries.get(key)
    const turns = previous?.turns.slice() ?? []
    const params = { agentId: q.profile, sessionKey: q.sid }
    const save = (rows: SideTurn[], notice?: string) => {
      if (!wire.current()) throw Error('The OpenClaw session changed. Reopen Side Chat.')
      const value = {
        turns: rows.slice(-24),
        notice,
        revision: randomUUID(),
        canAsk: wire.write && wire.supports('sessions.companion.ask'),
        canClear: wire.write && wire.supports('sessions.companion.reset'),
      }
      this.entries.delete(key)
      this.entries.set(key, value)
      if (this.entries.size > 80) this.entries.delete(this.entries.keys().next().value!)
      return value
    }
    if (q.action === 'history') {
      if (!wire.supports('sessions.companion.state'))
        return save(
          turns,
          wire.supports('sessions.companion.ask')
            ? 'Only this connection’s questions are available.'
            : unavailable,
        )
      const result = await wire.request('sessions.companion.state', params, 15000)
      if (!Array.isArray(result.exchanges)) throw Error('Could not read side chat history.')
      const entries: SideTurn[] = []
      for (const raw of result.exchanges.slice(-24)) {
        const row = record(raw)
        const question = delivered(row.question),
          answer = delivered(row.answer)
        if (!question || !answer) continue
        const at = sideDate(row.ts ?? row.answeredAtMs ?? row.createdAtMs)
        const index = turns.findIndex(
          (t) => !t.error && t.question === question && t.answer === answer && t.at === at,
        )
        entries.push(index < 0 ? { id: randomUUID(), question, answer, at } : turns.splice(index, 1)[0])
      }
      return save([...entries, ...turns.filter((t) => t.error)])
    }
    if (!wire.write) throw Error('Side Chat is read-only for this account.')
    if (q.action === 'clear') {
      if (!previous || previous.revision !== q.revision || !wire.supports('sessions.companion.reset'))
        throw Error('Refresh Side Chat before clearing it.')
      const result = await wire.request('sessions.companion.reset', params, 15000)
      if (result.ok !== true) throw Error('The gateway did not confirm clearing Side Chat.')
      return save([])
    }
    if (!wire.supports('sessions.companion.ask')) throw Error(unavailable)
    const retry = q.action === 'retry' ? turns.find((t) => t.id === q.id && t.error) : undefined
    if (q.action !== 'ask' && !retry) throw Error('Choose a failed side question to retry.')
    const question = retry?.question ?? (q.action === 'ask' ? string(q.question).trim() : '')
    const selection = retry?.selection ?? (q.action === 'ask' ? string(q.selection).trim() : '')
    if (!question || question.length > sideLimit || selection.length > selectionLimit)
      throw Error('Use a question of up to 400 characters and a selection of up to 16,000.')
    const turn: SideTurn = { id: retry?.id ?? randomUUID(), question, selection: selection || undefined }
    if (retry) turns.splice(turns.indexOf(retry), 1, turn)
    else turns.push(turn)
    try {
      const result = await wire.request(
        'sessions.companion.ask',
        { ...params, question, ...(selection ? { selectionContext: selection } : {}) },
        60000,
      )
      turn.answer = delivered(result.answer)
      turn.at = sideDate(result.ts)
      if (!turn.answer) turn.error = 'The gateway returned an empty answer.'
    } catch (e) {
      turn.error = ['SESSION_COMPANION_BUSY', 'BUSY'].includes(string(record(e).code))
        ? busy
        : 'The side question could not be answered. Try again.'
    }
    return save(turns)
  }
}
