import { quietText } from './goalChat'
import type { HQTask } from './tasks'

export const askUpdate =
  "Bring this task's Task Page up to date: check where it stands, then update it with tasks_update (page, steps, made, status)."

/** Names the task, for a chat that hasn't heard its details yet. It may hold only plain words, as it shows no bubble. */
export const updateWords = (task: Pick<HQTask, 'id'>) => quietText(askUpdate + ' (Task id ' + task.id + ')')

// A Task Page is for work a Bot does, or has written about.
export const offersTaskPage = (task: Pick<HQTask, 'who' | 'pageAt'>) => task.who !== 'me' || !!task.pageAt

const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

// The page's own script writes its times in the reader's zone. The Mac shows the page without
// scripts, so it writes the same words here: "Today 3:30 PM", "Tue 3:30 PM", "Nov 3 3:30 PM".
export function pageTime(value: string, now = new Date(), locale?: string) {
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = new Date(dayOnly ? value + 'T12:00:00' : value)
  if (Number.isNaN(date.getTime())) return
  const gap = Math.round((start(date) - start(now)) / 864e5)
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, options).format(date)
  const when =
    gap === 0
      ? 'Today'
      : gap === -1
        ? 'Yesterday'
        : gap === 1
          ? 'Tomorrow'
          : Math.abs(gap) < 7
            ? format({ weekday: 'short' })
            : format({
                month: 'short',
                day: 'numeric',
                ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
              })
  return dayOnly ? when : when + ' ' + format({ hour: 'numeric', minute: '2-digit' })
}

// A shared copy is named after its task.
export function pageFile(title: string, fallback = 'Task Page') {
  const name = title
    .replace(/[/:\\\x00-\x1f]/g, '-')
    .slice(0, 60)
    .trim()
  return (!name || name.startsWith('.') ? fallback : name) + '.html'
}
