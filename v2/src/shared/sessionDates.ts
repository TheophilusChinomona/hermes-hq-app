import { language, uiText, type InterfaceLanguage } from './localization'

// A day in the combined gateway list runs from 4 AM, so a chat at 12:30 AM belongs with the evening before it.
const rollover = 4 * 3_600_000,
  oneDay = 86_400_000
const tags = { en: 'en-US', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' } as const

/** The calendar day a time counts toward, as yyyy-mm-dd. `day` formats a time in the chosen time zone. */
export const listDay = (time: number, day: (time: number) => string) => day(time - rollover)

// Monday is 1 and Sunday 7, as `Intl` counts them.
export function firstWeekday(locale = Intl.DateTimeFormat().resolvedOptions().locale): number {
  const info = new Intl.Locale(locale) as Intl.Locale & {
    weekInfo?: { firstDay: number }
    getWeekInfo?: () => { firstDay: number }
  }
  return (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay ?? 7
}

/** The section of the combined gateway list a chat belongs to: the days, then weeks, then months, as on iPhone. */
export function dateSection(
  time: number,
  today: string,
  day: (time: number) => string,
  weekStarts = firstWeekday(),
  locale: InterfaceLanguage = language,
) {
  if (!time || !Number.isFinite(new Date(time).getTime())) return uiText('Earlier', locale)
  const own = listDay(time, day),
    at = Date.parse(own),
    now = Date.parse(today)
  // A time a little ahead reads as today.
  if (at >= now) return uiText('Earlier today', locale)
  if (at >= now - oneDay) return uiText('Yesterday', locale)
  const week = now - ((new Date(now).getUTCDay() - (weekStarts % 7) + 7) % 7) * oneDay
  if (at >= week) return uiText('Earlier this week', locale)
  if (at >= week - 7 * oneDay) return uiText('Last week', locale)
  if (own.slice(0, 7) === today.slice(0, 7)) return uiText('Earlier this month', locale)
  return new Intl.DateTimeFormat(tags[locale], {
    timeZone: 'UTC',
    month: 'long',
    ...(own.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' as const }),
  }).format(at)
}

export const recentSections = ['Today', 'Yesterday', 'This Week', 'Older'] as const

/** The Chats list's four sections, by the calendar's own days. This Week is the five days before yesterday. */
export function recentSection(
  time: number,
  today: string,
  day: (time: number) => string,
): (typeof recentSections)[number] {
  if (!time || !Number.isFinite(new Date(time).getTime())) return 'Older'
  const days = Math.round((Date.parse(today) - Date.parse(day(time))) / oneDay)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'This Week' : 'Older'
}

export const botSections = ['Active', 'Pinned', 'Today', 'Earlier'] as const

/** One Bot's other chats: at work or not read yet, pinned, then today's and the rest. The first that fits wins. */
export function botSection(
  chat: { waiting: boolean; working: boolean; unread: boolean; pinned: boolean; time: number },
  today: string,
  day: (time: number) => string,
): (typeof botSections)[number] {
  if (chat.waiting || chat.working || chat.unread) return 'Active'
  if (chat.pinned) return 'Pinned'
  return chat.time && Number.isFinite(new Date(chat.time).getTime()) && day(chat.time) >= today
    ? 'Today'
    : 'Earlier'
}
