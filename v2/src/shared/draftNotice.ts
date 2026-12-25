import { uiText } from './localization'
import type { MacMail } from './macAccess'
import type { ClearNotices, Notice } from './notifications'

export const draftEvent = (id: string) => 'draft:' + id
export const clearDraft = (id: string): ClearNotices => ({
  eventId: draftEvent(id),
  includeReminders: true,
})
export type ReadyDraft = Pick<MacMail, 'id' | 'kind' | 'profile' | 'to' | 'body'>
export function draftSnippet(body: string, words = 8) {
  const parts = body.split(/\s+/).filter(Boolean)
  return parts.length > words ? parts.slice(0, words).join(' ') + '…' : body.trim()
}
/** "Otto wrote an email" and "To ann@example.com: can you look at…", as on iPhone. */
export function draftNotice(draft: ReadyDraft, bot: string, showBody: boolean): Notice {
  const [first] = draft.to
  const who = first || uiText('someone')
  const label =
    draft.to.length > 1
      ? uiText('%1 & %2 more')
          .replace('%1', () => who)
          .replace('%2', () => String(draft.to.length - 1))
      : who
  return {
    profile: draft.profile,
    mail: true,
    category: 'work',
    eventId: draftEvent(draft.id),
    title: uiText(draft.kind === 'text' ? '%@ wrote a text message' : '%@ wrote an email').replace(
      '%@',
      () => bot || 'Hermes',
    ),
    detail: showBody
      ? uiText('To %1: %2')
          .replace('%1', () => label)
          .replace('%2', () => draftSnippet(draft.body))
      : uiText('Review it in Settings → Device Access.'),
  }
}
