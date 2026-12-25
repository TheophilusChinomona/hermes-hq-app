import { Eye } from 'lucide-react'
import { usePresence } from '../botPresence'
import { uiText } from '../shared/localization'
import type { Bot } from '../shared/types'
import { watchTaskBrowser } from './chatViewing'
import { useBrowserFollow } from './useBrowserFollow'

/** The Bot asks for a hand in the browser it uses for this task, even while its turn still runs. */
export function TaskBrowserAsk({ bot, sid }: { bot: Bot; sid?: string }) {
  useBrowserFollow()
  // Only the chat that used the browser last. The Bot's other chats say nothing about this task.
  const row = usePresence((s) =>
    sid
      ? s.browsers
          .filter((item) => item.profile === bot.id && item.driver === sid)
          .sort((a, b) => b.agentAt - a.agentAt)[0]
      : undefined,
  )
  const watch = watchTaskBrowser(bot, sid)
  if (!row?.asking || row.control !== 'bot' || !watch) return null
  return (
    <div className="task-browser-ask" role="status">
      <strong>{uiText('%@ needs you in its browser').replace('%@', () => bot.name)}</strong>
      {row.ask && <p>{row.ask}</p>}
      <button type="button" className="primary" onClick={() => watch.action?.()}>
        <Eye size={15} /> {watch.label}
      </button>
    </div>
  )
}
