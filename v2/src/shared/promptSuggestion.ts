import {
  EMPTY_PROMPT_SUGGESTION,
  offeredPromptSuggestion,
  PROMPT_SUGGESTION_FRAME_TYPES,
  trackPromptSuggestion,
  type PromptSuggestionTrack,
} from '../../vendor/hermes/prompt-suggestion'
import type { Message, Thread } from './types'

// Hermes makes the suggestion and its own client rule decides when it applies (vendor/hermes).
// This file only maps that rule onto an HQ chat.

/** Off until the person turns it on in Settings, Typing & shortcuts. */
export const suggestMessageKey = 'hqn.suggestNextMessage'

/** `after` is the newest message when a suggestion came. A reload, an undo or a report from elsewhere can change it. */
export type SuggestionTrack = PromptSuggestionTrack & { after?: string }

const newest = (rows: Message[]) =>
  rows.findLast((m) => m.role === 'user' || m.role === 'assistant' || !!m.update)?.id

export function trackSuggestion(
  track: SuggestionTrack | undefined,
  type: string,
  payload: Record<string, unknown>,
  rows: Message[],
): SuggestionTrack | undefined {
  if (!PROMPT_SUGGESTION_FRAME_TYPES.has(type)) return track
  const before = track ?? EMPTY_PROMPT_SUGGESTION
  const next = trackPromptSuggestion(before, { type, payload })
  if (next === before) return track
  return type === 'prompt.suggestion' ? { ...next, after: newest(rows) } : next
}

export function offeredSuggestion(t: Thread | undefined) {
  if (!t?.suggestion?.text || t.suggestion.after !== newest(t.rows)) return
  return (
    offeredPromptSuggestion(t.suggestion, {
      hasDraft: !!(t.draft || t.files.length || t.links?.length || t.quoted),
      busy: !!(t.running || t.submitting || t.compacting || t.held || t.queued.length),
      blocked: !!t.prompts.length,
    }) ?? undefined
  )
}
