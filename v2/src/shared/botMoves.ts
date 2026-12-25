import { movedKey, nextPinOrder } from '../hq/pinned-model'

/** Moves for a list on screen: `shown` is the block the row sits in. A Bot without a neighbour on that side stays. */
export function movedBlock(shown: string[], id: string, by: -1 | 1): string[] | undefined {
  const from = shown.indexOf(id)
  const to = from + by
  return from < 0 || to < 0 || to >= shown.length ? undefined : movedKey(shown, from, to)
}

/** The saved row order after a move. `all` is every row in its current order, so the first move out of
 *  Recent activity keeps the rest of the list where the person last saw it. */
export function movedRows(saved: string[], all: string[], shown: string[], moved: string[]): string[] {
  const placed = nextPinOrder(saved, all, all, Infinity)
  return nextPinOrder(placed, shown, moved, Infinity)
}
