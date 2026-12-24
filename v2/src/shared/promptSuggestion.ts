import { string } from './identity'
import type { Message, Thread } from './types'

/** Hermes predicts one next message after a finished turn. It fills the draft and never sends. */
export type SuggestionTrack = {
  turnId?: string
  done?: boolean
  text?: string
  dismissed?: boolean
  /** The request this suggestion follows. A gap in the stream can hide a newer turn. */
  after?: string
}
const lastRequest = (rows: Message[]) => rows.findLast((m) => m.role === 'user')?.text

/** Feed every start, completion and suggestion of one session, in order. */
export function trackSuggestion(
  track: SuggestionTrack | undefined,
  type: string,
  payload: Record<string, unknown>,
  rows: Message[],
): SuggestionTrack | undefined {
  if (type === 'message.start') return string(payload.turn_id) ? { turnId: string(payload.turn_id) } : undefined
  if (!track) return
  if (type === 'message.complete') return track.done ? track : { ...track, done: true }
  if (type !== 'prompt.suggestion') return track
  const text = string(payload.text).trim().slice(0, 2000)
  if (!text || !track.done || payload.turn_id !== track.turnId) return track
  return { ...track, text, dismissed: false, after: lastRequest(rows) }
}

type Draft = Pick<Thread, 'suggestion' | 'draft' | 'files' | 'links' | 'quoted' | 'running' | 'submitting' | 'held' | 'queued' | 'prompts' | 'rows'>
export function offeredSuggestion(t: Draft) {
  const s = t.suggestion
  if (!s?.text || !s.done || s.dismissed || s.after !== lastRequest(t.rows)) return
  if (t.draft || t.files.length || t.links?.length || t.quoted) return
  if (t.running || t.submitting || t.held || t.queued.length || t.prompts.length) return
  return s.text
}

type Key = { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing?: boolean }
const plain = (e: Key) => !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
export const acceptsSuggestion = (e: Key) => plain(e) && (e.key === 'Tab' || e.key === 'ArrowRight')
export const acceptsPast = (e: Key) => plain(e) && (e.key === 'ArrowRight' || e.key === 'End')
