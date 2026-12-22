import { uiText } from '../shared/localization'
import { Bell, BellOff } from 'lucide-react'
import { isMuted, muteOptions } from '../shared/notifications'
import type { Bot } from '../shared/types'
import { get, muteBot, useHQ } from '../store'
import type { Action } from './ui'

// v1 showed the muted Bot’s bell on each of its sessions. This controls the
// Bot on this Mac. Project notification rules and chat read marks stay intact.
export function MutedBot({ profile }: { profile: string }) {
  const muted = useHQ((state) => isMuted(state.prefs, profile))
  if (!muted) return null
  return <BellOff className="session-muted" role="img" aria-label={uiText("Bot muted")} size={13} />
}

export function botMuteActions(bot: Bot, showName = false): Action[] {
  const { prefs, host } = get()
  const muted = isMuted(prefs, bot.id)
  const target = bot.members ? 'group' : 'Bot'
  const name = showName ? ' ' + bot.name : ''
  function set(hours?: number | 'forever') {
    const state = get()
    if (state.host?.gatewayId !== host?.gatewayId || !state.bots.some((b) => b.id === bot.id)) return
    if (hours || isMuted(state.prefs, bot.id)) muteBot(bot.id, hours)
  }
  return [
    ...(muted ? [{ label: 'Unmute' + name, icon: Bell, action: () => set() }] : []),
    {
      label: muted ? uiText("Change mute duration") : 'Mute ' + target + name,
      icon: BellOff,
      sub: [
        ...muteOptions.map(([label, hours]) => ({ label, action: () => set(hours) })),
        {
          label: uiText("Until I unmute"),
          checked: prefs.muted.includes(bot.id),
          action: () => set('forever'),
        },
      ],
    },
  ]
}
