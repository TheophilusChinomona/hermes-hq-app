import { uiText } from './localization'
import type { IdeasLook } from './tasks'
import { taskDates } from './taskViews'

// When the Bots last looked for ideas, as the iPhone says it. The daily time is on the gateway's own clock.
export function lookedWords(
  look: Pick<IdeasLook, 'at' | 'ranAt'>,
  language: string,
  timezone: string,
  now = new Date(),
) {
  const at = new Intl.DateTimeFormat(language || undefined, {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date('2000-01-01T' + look.at + ':00Z'))
  const seconds = (now.getTime() - Date.parse(look.ranAt)) / 1000
  if (!Number.isFinite(seconds)) return { at, looked: uiText('Looks at %@').replace('%@', at) }
  if (seconds < 60) return { at, looked: uiText('Looked just now') }
  const ago =
    seconds < 3600
      ? uiText('%@ min ago').replace('%@', String(Math.floor(seconds / 60)))
      : seconds < 86400
        ? uiText('%@ h ago').replace('%@', String(Math.floor(seconds / 3600)))
        : dayWords(look.ranAt, language, timezone, now)
  return { at, looked: uiText('Looked %@').replace('%@', ago) }
}
function dayWords(at: string, language: string, timezone: string, now: Date) {
  const dates = taskDates(language, timezone, now)
  const day = dates.day(at)
  return day === new Date(Date.parse(dates.today) - 86400000).toISOString().slice(0, 10)
    ? uiText('Yesterday')
    : dates.label(day)
}
