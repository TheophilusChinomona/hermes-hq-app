import type { TaskList } from './tasks'
import { record, string } from './identity'

// What the task behind a 'Mark done?' card is now. `undefined` means nothing
// can be said: the card stays as made and a press gets the ordinary review.
export type CardTask =
  | { kind: 'done' | 'kept' | 'gone' }
  | { kind: 'open'; rev: number; text: string }

const content = (due: unknown, steps: unknown) => JSON.stringify([string(due),
  (Array.isArray(steps) ? steps : []).map(record).map(s => [s.title, s.who === 'bot', s.done === true])])

export function cardTask(
  card: { title: string; data: Record<string, unknown> },
  profile: string,
  list: TaskList | undefined,
): CardTask | undefined {
  // A cached copy or a switched off add-on cannot speak for the task.
  if (!list || list.offline || list.enabled === false) return
  const { data } = card
  const item = list.tasks.find(t => t.id === data.id)
  if (!item) return { kind: 'gone' }
  if (item.queued || typeof data.rev !== 'number' || item.rev < data.rev) return
  if (item.status === 'done') return { kind: 'done' }
  const offer = item.offer
  if (!offer) return
  if (offer.kept) return { kind: 'kept' }
  // The words of an offer may be newer: the card shows them before a press.
  // Everything else it showed has to be what the person saw.
  if (offer.by !== profile || !offer.text || item.title !== card.title || item.who === 'bot' ||
    (item.bot && item.bot !== profile) || (item.chat && item.chat.profile !== profile) ||
    item.who !== (data.who ?? 'me') || string(item.bot) !== string(data.bot) ||
    (item.status === 'needs_you' && data.status !== 'needs_you') ||
    content(item.due, item.steps) !== content(data.due, data.steps)) return
  return { kind: 'open', rev: item.rev, text: offer.text }
}
