import { cleanPreviewText } from '../hq/bot-preview'
import { searchText } from './searchText'
import type { Bot } from './types'

type Text = string | null | undefined

/** The words of a search. A leading @ is how people type a handle, never part of it. */
export const searchWords = (query: string) =>
  searchText(query)
    .split(/\s+/)
    .map((word) => word.replace(/^@/, ''))
    .filter(Boolean)

/** Every word has to be somewhere in the fields, in any order, whatever its accents or case. */
export function matchesSearch(fields: Text[], query: string) {
  const text = searchText(fields.filter(Boolean).join('\n'))
  return searchWords(query).every((word) => text.includes(word))
}

/** The last message as the list shows it, so a search never matches markup that nobody sees. */
export const lastMessage = (bot: Pick<Bot, 'preview'>) => cleanPreviewText(bot.preview)

/** The Bots list's search: name, handle, description and last message. */
export const matchesBotSearch = (
  bot: Pick<Bot, 'name' | 'id' | 'description' | 'preview' | 'members'>,
  query: string,
  ...more: Text[]
) => matchesSearch([bot.name, bot.members ? '' : bot.id, bot.description, lastMessage(bot), ...more], query)
