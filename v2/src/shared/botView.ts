import type { Bot } from './types'
import { botSortTime } from './identity'

export type BotSort = 'recent' | 'manual'
// A saved drag order predates the explicit sort preference. Keep it on upgrade.
export function botViewSort(sort: BotSort | undefined, rowOrder: string[]): BotSort {
  return sort ?? (rowOrder.length ? 'manual' : 'recent')
}
export function orderBotRows(bots: Bot[], sort: BotSort, rowOrder: string[]): Bot[] {
  return [...bots].sort((a, b) => sort === 'recent'
    ? botSortTime(b) - botSortTime(a)
    : (rowOrder.indexOf(a.id) + 1 || 1e5) - (rowOrder.indexOf(b.id) + 1 || 1e5))
}
export const botKinds = [['all', 'All'], ['bots', 'Bots'], ['groups', 'Group chats']] as const
export const botActivities = [['all', 'Any time'], ['active', 'Active now'], ['recent', 'Recently active'], ['older', 'Older']] as const
export type BotKind = typeof botKinds[number][0]
export type BotActivity = typeof botActivities[number][0]
const week = 7 * 24 * 60 * 60 * 1000
export function matchesBotView(bot: Bot, kind: BotKind, activity: BotActivity, working: boolean, now: number) {
  if (kind === 'bots' && bot.members || kind === 'groups' && !bot.members) return false
  switch (activity) {
    case 'active': return working
    case 'recent': return !!bot.lastActive && now - bot.lastActive <= week
    case 'older': return !bot.lastActive || now - bot.lastActive > week
    default: return true
  }
}
