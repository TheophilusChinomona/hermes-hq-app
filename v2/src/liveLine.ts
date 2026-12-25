import { quietStep } from './shared/chat-steps'
import { toolPhrase } from './shared/tool-phrase'
import { uiText } from './shared/localization'
import type { Thread } from './shared/types'
import { waitingPrompt } from './shared/waitingPrompt'

/** The step a reply is on. It stays named while the Bot thinks about the result, until the reply itself is written. */
export function stepLine(thread: Thread | undefined) {
  if (!thread?.running) return undefined
  const last = thread.rows.findLast(
    (row) =>
      row.role === 'user' ||
      (row.role === 'tool'
        ? !quietStep(row)
        : row.role === 'assistant' && !row.commentary && !!row.text.trim()),
  )
  const words = last?.role === 'tool' ? toolPhrase(last) : ''
  return words ? words[0].toUpperCase() + words.slice(1) + '…' : undefined
}

/** A listed chat's second line while it works or waits: the step it is on, or what it wants. */
export function liveLine(thread: Thread | undefined, waiting: boolean, busy: boolean | undefined) {
  if (waiting) {
    const prompt = thread && waitingPrompt(thread.prompts)
    return prompt && uiText(prompt.text).replace('%@', String(prompt.count))
  }
  return busy ? stepLine(thread) : undefined
}
