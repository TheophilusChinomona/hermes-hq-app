import type { Message, Receipt, Thread } from './types'

type Chat = Pick<
  Thread,
  | 'submitting'
  | 'running'
  | 'held'
  | 'prompts'
  | 'queued'
  | 'branch'
  | 'readonly'
  | 'archived'
  | 'loading'
  | 'error'
  | 'cachedAt'
>
/** A share waits for nobody: a chat with a turn, a question or a queue of its own is left alone. */
export function shareBusy(chat?: Chat) {
  return (
    !chat ||
    !!(
      chat.submitting ||
      chat.running ||
      chat.held ||
      chat.prompts.length ||
      chat.queued.length ||
      chat.branch ||
      chat.readonly ||
      chat.archived ||
      chat.loading ||
      chat.error ||
      chat.cachedAt
    )
  )
}

/** Only a refusal, or a send that never began, may be tried again. */
export function sendOutcome(
  receipt: Pick<Receipt, 'status'> | undefined,
  delivery: Message['delivery'],
): 'sent' | 'failed' | 'uncertain' {
  if (receipt) return receipt.status === 'unknown' ? 'uncertain' : 'sent'
  return delivery === 'unknown' || delivery === 'sending' ? 'uncertain' : 'failed'
}
