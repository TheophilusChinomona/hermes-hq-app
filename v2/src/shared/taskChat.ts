import type { Message } from './types'

export type Glimpse = { id: string; text: string; mine: boolean; time: number }

const spoken = (row: Message) =>
  (row.role === 'user' || row.role === 'assistant') && !row.update && !!(row.text.trim() || row.files?.length)

// What a task shows of its chat: how much was said, and the last thing.
export function taskGlimpse(rows: Message[], words: (row: Message) => string = (row) => row.text) {
  const said = rows.filter(spoken)
  const last = said.at(-1)
  return {
    count: said.length,
    asked: said.some((row) => row.role === 'user'),
    latest:
      last &&
      ({ id: last.id, text: words(last), mine: last.role === 'user', time: last.time } as
        Glimpse | undefined),
  }
}

// A reply is new when the Bot wrote it after the task was opened and the chat has not been read since.
export const newReply = (latest: Glimpse | undefined, since: number) =>
  !!latest && !latest.mine && latest.time > since
