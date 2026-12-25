import { uiText } from './localization'
import type { QuickAction } from './quickActions'
import { taskDates } from './taskViews'
import type { HQTask } from './tasks'

const count = (key: string, value: number) => uiText(key).replace('%@', String(value))

/** "2 due today", or "5 open" when none is. Nothing for an empty list. */
export function taskDetail(tasks: HQTask[], timezone: string, now = new Date()) {
  const open = tasks.filter((task) => task.status !== 'done')
  if (!open.length) return
  const dates = taskDates('', timezone, now)
  const due = open.filter((task) => dates.day(task.due) === dates.today).length
  return due ? count('%@ due today', due) : count('%@ open', open.length)
}

export function favoriteDetail(tiles: QuickAction[], here: (action: QuickAction) => boolean) {
  const saved = tiles.filter((action) => action.kind !== 'section' && here(action)).length
  return saved ? count('%@ saved', saved) : undefined
}

export const pinnedDetail = (pins: number) => (pins ? count('%@ pinned', pins) : undefined)
export const artifactDetail = (items: number) =>
  !items ? undefined : items === 1 ? uiText('1 item') : count('%@ items', items)
