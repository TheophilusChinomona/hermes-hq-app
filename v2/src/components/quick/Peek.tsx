import { presenceOf, usePresence } from '../../botPresence'
import { keyFor } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import { computerCall } from '../../shared/notifications'
import type { QuickAction } from '../../shared/quickActions'
import type { Thread } from '../../shared/types'
import { get, modal, selectBot, useHQ } from '../../store'
import { viewingActions } from '../chatViewing'
import { GroupFace } from '../Sidebar'
import { useBrowserFollow } from '../useBrowserFollow'
import { favoriteSize } from './targets'

const browsing = (t?: Thread) =>
  !!t?.running && t.rows.some((m) => m.pending && m.name?.startsWith('browser_'))
const atScreen = (t?: Thread) => !!t?.running && t.rows.some((m) => m.pending && computerCall(m.name || ''))

/** What any Bot is doing in its browser or on its screen, open here or not, and a way to look when none is. */
export function Peek({ a }: { a: QuickAction }) {
  useBrowserFollow()
  const presence = usePresence()
  const threads = useHQ((s) => s.threads)
  const online = useHQ((s) => s.status === 'online')
  const bots = useHQ((s) => s.bots).filter((b) => !b.hidden && !b.members)
  if (!online) return <small>{uiText('No live browser or screen activity.')}</small>
  const active = bots.flatMap((bot) => {
    const t = Object.values(threads).find(
      (chat) => chat.profile === bot.id && chat.sid && !chat.archived && (browsing(chat) || atScreen(chat)),
    )
    const seen = presenceOf(presence, bot, threads[keyFor(bot.id)])
    // A browser tool also counts as computer use. What the chat or the browser itself says is more exact.
    const screen = atScreen(t) || (seen.usingComputer && !seen.browserLine && !browsing(t))
    return screen || seen.browserLine || browsing(t) ? [{ bot, t, screen, line: seen.browserLine }] : []
  })
  // The card's own Bot first, then whoever is busy.
  const first = active.find(({ bot }) => bot.id === a.bot) ?? active[0]
  if (!first) {
    const lead = bots.find((b) => b.id === a.bot) ?? bots[0]
    return (
      <>
        <small>{uiText('No live browser or screen activity.')}</small>
        {lead && favoriteSize(a) !== 'small' && favoriteSize(a) !== 'mini' && (
          <div className="qa-buttons">
            <GroupFace bot={lead} size={24} />
            {viewingActions(lead).map(({ label, icon: Icon, action }) => (
              <button key={label} className="secondary" aria-description={lead.name} onClick={action}>
                <Icon size={14} /> {uiText(label === 'Watch browser' ? 'Watch Browser' : 'Bot Screen')}
              </button>
            ))}
          </div>
        )}
      </>
    )
  }
  const { bot, t, screen, line } = first
  const watch = viewingActions(bot).find(
    (action) => action.label === (screen ? 'View screen' : 'Watch browser'),
  )
  async function open() {
    if (!t?.sid) return watch?.action()
    // The chat that is doing it is known here, so it comes along.
    await selectBot(bot.id, t.sid)
    const now = get()
    const thread = now.threads[now.key]
    if (thread?.profile !== bot.id || now.status !== 'online') return
    modal(screen ? 'screen' : 'watchBrowser', bot.id)
  }
  return (
    <>
      <div className="qa-buttons">
        <GroupFace bot={bot} size={24} />
        <strong>
          {screen ? uiText('Computer') : uiText('Browser')} · @{bot.id}
        </strong>
      </div>
      <small>{line ?? (screen ? uiText('Using its screen') : uiText('Using its browser'))}</small>
      {active.length > 1 && <small>{uiText('+%@ more').replace('%@', String(active.length - 1))}</small>}
      {watch && (
        <button className="link" onClick={() => void open()}>
          {uiText('Watch')}
        </button>
      )}
    </>
  )
}
