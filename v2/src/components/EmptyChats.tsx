import { Archive, CircleCheck, ListFilter, MessagesSquare, Search, type LucideIcon } from 'lucide-react'
import { emptyWords, type EmptyIcon, type EmptyList } from '../shared/emptyChats'
import { uiText } from '../shared/localization'
import { useHQ } from '../store'

const icons: Record<EmptyIcon, LucideIcon> = {
  done: CircleCheck,
  archive: Archive,
  filter: ListFilter,
  search: Search,
  chats: MessagesSquare,
}

/** What an empty list says, and the one thing to do about it. */
export function EmptyChats({
  list,
  showAll,
  clear,
  compose,
}: {
  list: EmptyList
  showAll: () => void
  clear: () => void
  compose?: () => void
}) {
  const recording = useHQ((s) => !!s.recording)
  const { icon, title, detail, action } = emptyWords(list)
  const Icon = icons[icon]
  const name = list.text || list.bot || ''
  const words = (text: string) => uiText(text).replace('%@', () => name)
  const alone = action === 'new' && !!list.bot
  return (
    <div className="library-empty" role="status">
      <Icon size={28} aria-hidden="true" />
      <h3>{words(title)}</h3>
      {detail && <p>{words(detail)}</p>}
      {action === 'all' && (
        <button className="secondary" onClick={showAll}>
          {uiText('Show all chats')}
        </button>
      )}
      {action === 'new' && compose && (
        <button className="secondary" disabled={recording} onClick={compose}>
          {uiText('New chat')}
        </button>
      )}
      {(action === 'clear' || alone) && (
        <button className="secondary" onClick={clear}>
          {uiText('Clear filters')}
        </button>
      )}
    </div>
  )
}
