import { uiText } from '../shared/localization'
import { useRef, useState } from 'react'
import { CalendarClock, CalendarDays, Sun, Sunrise } from 'lucide-react'
import { offsetDate, type Calendar } from '../shared/taskSchedule'
import type { HQTask } from '../shared/tasks'
import { anchor, Menu, type MenuPoint } from './ui'

export function TaskScheduleMenu({
  task,
  dates,
  dueText,
  disabled,
  schedule,
}: {
  task: HQTask
  dates: Calendar
  dueText: string
  disabled: boolean
  schedule: (day: string) => void
}) {
  const [at, show] = useState<MenuPoint>()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const due = dates.day(task.due)
  function close() {
    show(undefined)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className={'task-schedule' + (due && due < dates.today ? ' danger' : '')}
        aria-label={'Schedule ' + task.title}
        title={dates.label(task.due) || uiText("Schedule task")}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => show(at ? undefined : anchor(e, false, true))}
      >
        {dueText || <CalendarClock size={16} />}
      </button>
      {at && (
        <Menu
          at={at}
          trigger={trigger.current}
          close={close}
          items={[
            { label: 'Today', icon: Sun, day: dates.today },
            { label: 'Tomorrow', icon: Sunrise, day: dates.tomorrow },
            { label: 'Next week', icon: CalendarDays, day: offsetDate(dates.today, 7) },
          ].map(({ label, icon, day }) => ({
            label,
            icon,
            checked: due === day,
            disabled: due === day,
            hint: day === dates.today || day === dates.tomorrow ? undefined : dates.label(day),
            action: () => schedule(day),
          }))}
        />
      )}
    </>
  )
}
