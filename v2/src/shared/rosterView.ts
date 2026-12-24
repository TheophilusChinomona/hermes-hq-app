import { botActivities, botKinds, type BotActivity, type BotKind } from './botView'

/** One set of view choices for the Bots list while All Gateways is on. */
export type RosterView = {
  botKind?: BotKind
  botActivity?: BotActivity
  botSort?: 'recent' | 'manual'
  flatBots?: boolean
  botVisibility?: 'all' | 'pins' | 'none'
  showHiddenBots?: boolean
  pinnedLook?: 'faces' | 'rows'
  chatsUnder?: string
  gatewayOrder?: string[]
}

// Show and Activity are temporary filters. They start fresh with the app.
export const rosterFilters = ['botKind', 'botActivity'] as const
export const rosterPrefs = [
  'botSort',
  'flatBots',
  'botVisibility',
  'showHiddenBots',
  'pinnedLook',
  'chatsUnder',
  'gatewayOrder',
] as const

const choice = <T extends string>(value: unknown, options: readonly T[]) =>
  options.includes(value as T) ? (value as T) : undefined
const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined)

export function readRosterView(input: unknown, gateways: ReadonlySet<string>): RosterView {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const order = Array.isArray(v.gatewayOrder)
    ? [...new Set(v.gatewayOrder)].filter((id): id is string => typeof id === 'string' && gateways.has(id))
    : undefined
  const view: RosterView = {
    botKind: choice(v.botKind, botKinds.map(([id]) => id)),
    botActivity: choice(v.botActivity, botActivities.map(([id]) => id)),
    botSort: choice(v.botSort, ['recent', 'manual']),
    flatBots: flag(v.flatBots),
    botVisibility: choice(v.botVisibility, ['all', 'pins', 'none']),
    showHiddenBots: flag(v.showHiddenBots),
    pinnedLook: choice(v.pinnedLook, ['faces', 'rows']),
    chatsUnder: typeof v.chatsUnder === 'string' && v.chatsUnder.length <= 32 ? v.chatsUnder : undefined,
    gatewayOrder: order?.length ? order : undefined,
  }
  return Object.fromEntries(Object.entries(view).filter(([, value]) => value !== undefined))
}

/** Move one section among those a window shows. Gateways it doesn't list keep their place. */
export function moveGateway(order: string[], shown: string[], from: number, to: number) {
  const next = [...shown]
  next.splice(to, 0, ...next.splice(from, 1))
  const all = [...order, ...shown.filter((id) => !order.includes(id))]
  return all.map((id) => (shown.includes(id) ? next.shift()! : id))
}
