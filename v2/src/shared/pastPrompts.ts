import { maskSecrets } from './maskSecrets'
import type { Message } from './types'

export type PastPrompt = { text: string; time: number }
export const pastPromptLimit = 1000
export const pastPromptLength = 2000
export const pastPromptsKey = 'hq.composer.pastPrompts'

/** Only the person's own plain messages. Commands, quotes and anything secret stay out. */
export function pastPrompt(text: string) {
  const value = text.trim()
  if (value.length < 4 || value.length > pastPromptLength || /^[/>]/.test(value) || maskSecrets(value) !== value) return
  return value
}
export function ownPrompts(rows: Message[]): PastPrompt[] {
  return rows.flatMap((m) => {
    const text = m.role === 'user' && !m.author && !m.update && !m.delivery ? pastPrompt(m.text) : undefined
    return text ? [{ text, time: m.time || 0 }] : []
  })
}
/** Newest first, one row for each text. */
export function mergePrompts(saved: PastPrompt[], added: PastPrompt[]) {
  const newest = new Map<string, number>()
  for (const { text, time } of [...saved, ...added]) newest.set(text, Math.max(time, newest.get(text) ?? 0))
  return Array.from(newest, ([text, time]) => ({ text, time }))
    .sort((a, b) => b.time - a.time)
    .slice(0, pastPromptLimit)
}
/** The rest of the newest message that starts with this draft. */
export function pastRest(prompts: string[], draft: string) {
  if (draft.length < 3 || !draft.trim() || draft.includes('\n') || draft.startsWith('/')) return
  return prompts.find((text) => text.length > draft.length && text.startsWith(draft))?.slice(draft.length)
}
