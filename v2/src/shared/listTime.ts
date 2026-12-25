import { language, uiText } from './localization'

const tags = { en: 'en-US', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' } as const
const day = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()

/** A chat list's time, as on iPhone: "9:41 AM" today, "Yesterday", "Mon" this week, then "Aug 7" or "Aug 7, 2025". */
export function listTime(at: number, now = Date.now(), locale = language): string {
  if (!Number.isFinite(at) || at <= 0) return ''
  const date = new Date(at)
  const today = new Date(now)
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(tags[locale], options).format(date)
  // Rounding absorbs the 23 and 25 hour days around a clock change.
  const days = Math.round((day(today) - day(date)) / 86_400_000)
  if (days === 0) return format({ hour: 'numeric', minute: '2-digit' }).replace('\u202f', ' ')
  if (days === 1) return uiText('Yesterday', locale)
  if (days > 1 && days < 7) return format({ weekday: 'short' })
  return format({
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const }),
  })
}
