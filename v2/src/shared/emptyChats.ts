export type EmptyIcon = 'done' | 'archive' | 'filter' | 'search' | 'chats'
export type EmptyList = {
  // Words typed in the search field, and whether saved messages could not be searched.
  text: string
  failed: boolean
  // The list the person chose, how many filters narrow it, and the one Bot it shows.
  view: string
  filters: number
  bot?: string
}
type Words = { icon: EmptyIcon; title: string; detail?: string; action?: 'all' | 'clear' | 'new' }
const views: Record<string, Pick<Words, 'title' | 'icon' | 'detail'>> = {
  attention: { icon: 'done', title: 'Nothing needs your input' },
  running: { icon: 'done', title: 'No chats are working' },
  unread: { icon: 'done', title: 'All caught up' },
  archived: { icon: 'archive', title: 'No archived chats', detail: 'Chats you archive are kept here.' },
}
export function emptyWords({ text, failed, view, filters, bot }: EmptyList): Words {
  if (text)
    return failed
      ? {
          icon: 'search',
          title: 'Couldn’t search your gateway',
          detail: 'Showing loaded chats only, and none match “%@”.',
          ...(filters && { action: 'clear' as const }),
        }
      : { icon: 'search', title: 'No results for “%@”', ...(filters && { action: 'clear' as const }) }
  if (filters || (view !== 'all' && !Object.hasOwn(views, view)))
    return {
      icon: 'filter',
      title: 'No matching chats',
      detail: 'No chats match these filters.',
      action: filters ? 'clear' : 'all',
    }
  if (view !== 'all') return { ...views[view], action: 'all' }
  if (bot)
    return {
      icon: 'chats',
      title: '%@ has no chats yet',
      detail: 'New chats you start with %@ appear here.',
      action: 'new',
    }
  return {
    icon: 'chats',
    title: 'No chats yet',
    detail: 'New chats you start appear here. Each Bot’s main chat is in the sidebar under Bots.',
    action: 'new',
  }
}
