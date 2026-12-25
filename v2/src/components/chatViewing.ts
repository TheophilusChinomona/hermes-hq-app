import { macOrWindows } from '../shared/computer'
import { Eye, Monitor, type LucideIcon } from 'lucide-react'
import { get, modal, toast } from '../store'
import { isOpenClaw } from '../shared/availability'
import { uiText } from '../shared/localization'
import type { Bot } from '../shared/types'
import type { Action } from './ui'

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

/** Watches a Bot from one of its tasks. The task's own chat is found first, then any browser of that Bot. */
export function watchTaskBrowser(bot: Bot, sid?: string) {
  const { host, status } = get()
  if (!host || status !== 'online' || bot.members || isOpenClaw(host)) return
  const label = uiText('Watch Browser')
  // Viewers belong to a full window. A detached one asks it.
  if (window.hq.utility)
    return {
      label,
      icon: Eye,
      action: () =>
        void window.hq
          .windowAction({ action: 'focusOwner', intent: { type: 'watchBrowser', profile: bot.id, sid } })
          .catch(toast),
    }
  if (!macOrWindows(host.platform)) return { label, icon: Eye, action: () => modal('watchBrowser', bot.id) }
  return {
    label,
    icon: Eye,
    action: () =>
      void window.hq
        .windowAction({
          action: 'open',
          view: { kind: 'watchBrowser', profile: bot.id, bots: [bot], sid, chatOnly: !!sid },
        })
        .catch(() => modal('watchBrowser', bot.id)),
  }
}

/** The same actions under a Bot's row and in Bot Info, in the chosen language. Search needs the plain names. */
export const viewingMenu = (bot: Bot): (Action & { icon: LucideIcon })[] =>
  viewingActions(bot).map((item) => ({ ...item, label: uiText(item.label) }))
