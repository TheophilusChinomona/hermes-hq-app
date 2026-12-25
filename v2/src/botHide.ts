import { create } from 'zustand'
import { uiText } from './shared/localization'
import type { Bot } from './shared/types'
import { editBot, get, toast, type Preferences } from './store'

type Hidden = { gateway?: string; id: string; name: string; hint: string; write: Promise<void> }
export const useBotHide = create<{ undo?: Hidden }>(() => ({}))
let timer: ReturnType<typeof setTimeout> | undefined
const clear = (hidden: Hidden) => useBotHide.setState((s) => (s.undo === hidden ? { undo: undefined } : {}))

/** Where a hidden Bot can be found again, for the way this list is set up. */
export function hiddenHint(prefs: Pick<Preferences, 'showHiddenBots' | 'botVisibility'>) {
  if (prefs.botVisibility && prefs.botVisibility !== 'all') return uiText('Show all Bots to find it.')
  return prefs.showHiddenBots === false
    ? uiText('Turn on Show hidden Bots to find it.')
    : uiText('Find it under Hidden Bots, below your bots.')
}

/** Hides a Bot or group and offers Undo for eight seconds. Its pin and section stay with it. */
export async function hideBot(bot: Bot) {
  const hidden: Hidden = {
    gateway: get().host?.gatewayId,
    id: bot.id,
    name: bot.name,
    hint: hiddenHint(get().prefs),
    write: editBot(bot.id, { hidden: true }).then(() => undefined),
  }
  clearTimeout(timer)
  timer = setTimeout(() => clear(hidden), 8000)
  useBotHide.setState({ undo: hidden })
  try {
    await hidden.write
  } catch (error) {
    clear(hidden)
    toast(error)
  }
}

export async function undoHide() {
  const hidden = useBotHide.getState().undo
  if (!hidden) return
  clearTimeout(timer)
  clear(hidden)
  try {
    await hidden.write
  } catch {
    return // Hiding already failed and said so.
  }
  // The same handle on another gateway is another Bot.
  if (get().host?.gatewayId !== hidden.gateway) return
  try {
    await editBot(hidden.id, { hidden: false })
  } catch (error) {
    toast(error)
  }
}
