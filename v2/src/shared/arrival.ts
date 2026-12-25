import type { Bot } from './types'

const own = <T extends Pick<Bot, 'id' | 'members'>>(bots: T[]) => bots.filter((bot) => !bot.members)
/** The Bot whose face arrives: the main one, or the first when a gateway has no main Bot. */
export const arrivingBot = <T extends Pick<Bot, 'id' | 'members'>>(bots: T[]) =>
  own(bots).find((bot) => bot.id === 'default') ?? own(bots)[0]
/** The Bots that came with it. Groups are conversations, so they don't count. */
export const companions = <T extends Pick<Bot, 'id' | 'members'>>(bots: T[]) =>
  own(bots).filter((bot) => bot !== arrivingBot(bots))
