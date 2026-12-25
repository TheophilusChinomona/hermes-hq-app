/** How many chats matched in all ("23", or "40+" when a bot has further pages), once some are not shown. */
export function moreChats(shown: number, bots: { total: number; cursor?: string }[]): string | undefined {
  const total = bots.reduce((sum, bot) => sum + bot.total, 0)
  const further = bots.some((bot) => bot.cursor)
  return total > shown || further ? total + (further ? '+' : '') : undefined
}
