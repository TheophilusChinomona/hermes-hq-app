import { Star, StarOff } from 'lucide-react'
import { findFavorite, toggleFavorite, type FavoriteTarget } from '../shared/favoriteToggle'
import { uiText } from '../shared/localization'
import { get, pref, toast } from '../store'
import type { Bot } from '../shared/types'
import type { Action } from './ui'

export const favoriteScope = () => ({ gateway: get().host?.gatewayId, native: get().quickNativeGateway })

/** Add to Favorites, or Remove from Favorites when a card for the item is already there. */
export function favoriteAction(target: FavoriteTarget): Action {
  const on = !!findFavorite(get().prefs.quickBoard, target, favoriteScope())
  return {
    label: on ? uiText('Remove from Favorites') : uiText('Add to Favorites'),
    icon: on ? StarOff : Star,
    action: () => {
      // Read the board again. Another device can change it while the menu is open.
      const { quickBoard, quickPage } = get().prefs
      if (!!findFavorite(quickBoard, target, favoriteScope()) === on)
        pref({ quickBoard: toggleFavorite(quickBoard, target, favoriteScope(), quickPage).board })
      toast(on ? uiText('Removed from Favorites') : uiText('Added to Favorites'))
    },
  }
}

/** A hidden Bot can’t open from a card, so its menu only offers to take one away. */
export function botFavorite(bot: Bot): Action[] {
  const target: FavoriteTarget = bot.members
    ? { kind: 'group', room: bot.id, key: bot.roomKey, name: bot.name }
    : { kind: 'bot', bot: bot.id, name: bot.name }
  return bot.hidden && !findFavorite(get().prefs.quickBoard, target, favoriteScope())
    ? []
    : [favoriteAction(target)]
}
