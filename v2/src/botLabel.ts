/** A bot by its name. Two bots with one name keep their IDs, so they can be told apart. */
export const botLabel = (bot: { id: string; name: string }, bots: readonly { name: string }[]) =>
  bot.name && bots.filter((b) => b.name === bot.name).length < 2 ? bot.name : '@' + bot.id
