import { cardsFor, values, word, type Card } from './chatCards'
import { requestText } from './conversationText'
import { helpMessage } from './tasks'
import type { Message } from './types'

/** A card for a task the Bot has just put on the list. */
export const isAddedTask = (card: Card) => card.kind === 'task' && card.overline === 'Added to Tasks'

/** The task as the chat last showed it. A Bot often takes its part right after adding the task. */
export function addedTask(card: Card, later: Message[]) {
  const id = word(card.data, 'id')
  const newest = later
    .flatMap(cardsFor)
    .findLast((item) => item.kind === 'task' && word(item.data, 'id') === id)
  const data = newest?.data ?? card.data
  return {
    id,
    title: word(data, 'title') || card.title,
    rev: data.rev,
    who: word(data, 'who') || 'me',
    steps: values(data.steps).length,
  }
}

/** One task of the person's alone, with nothing split yet. */
export function offersHelp(card: Card, later: Message[], siblings: number) {
  const task = addedTask(card, later)
  return isAddedTask(card) && siblings === 1 && task.who === 'me' && !task.steps
}

/** The request is already in the chat, from this Mac or another device. */
export function askedForHelp(card: Card, later: Message[]) {
  const { id, title } = addedTask(card, later)
  const shown = requestText(helpMessage(title, id))
  return later.some((row) => row.role === 'user' && row.delivery !== 'failed' && row.text === shown)
}
