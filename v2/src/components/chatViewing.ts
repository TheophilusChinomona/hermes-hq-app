import { Eye, Monitor } from 'lucide-react'
import { get, modal } from '../store'
import { isOpenClaw } from '../shared/availability'
import type { Bot } from '../shared/types'

export function viewingActions(bot: Bot) {
  const { host, status } = get()
  if (!host || status !== 'online' || bot.members || isOpenClaw(host)) return []
  return [
    { label: 'Watch browser', icon: Eye, action: () => modal('watchBrowser', bot.id) },
    ...(!host.readOnly
      ? [{ label: 'View screen', icon: Monitor, action: () => modal('screen', bot.id) }]
      : []),
  ]
}
