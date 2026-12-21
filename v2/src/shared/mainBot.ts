import type { State } from '../store'
import { mainBotProfile } from './identity'

// An absent choice follows the gateway primary. An explicit empty choice
// (Ask Every Time) or a missing Bot must never silently pick another Bot.
export function localMainBot({ bots, host, prefs }: Pick<State, 'bots' | 'host' | 'prefs'>) {
  const saved = prefs.mainBots?.[host?.gatewayId ?? 'local']
  if (typeof saved === 'string') return mainBotProfile(bots, saved)
  const primary = mainBotProfile(
    bots,
    bots.find((b) => b.primary)?.id ?? (host?.engine === 'openclaw' ? 'main' : 'default'),
  )
  if (primary) return primary
  const visible = bots.filter((b) => !b.members && !b.hidden)
  return visible.length === 1 ? visible[0].id : ''
}
