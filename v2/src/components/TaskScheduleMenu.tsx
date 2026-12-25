import { uiText } from '../shared/localization'
import { useRef, useState } from 'react'
import { CalendarClock, CalendarDays, CalendarPlus, CalendarX, Sun, Sunrise } from 'lucide-react'
import { offsetDate, type Calendar } from '../shared/taskSchedule'
import type { HQTask } from '../shared/tasks'
import { TaskDateDialog } from './TaskDateDialog'
import { anchor, Menu, type Action, type MenuPoint } from './ui'

// The date button on a row and Schedule in its menu offer the same choices.
// A quick day keeps the clock time that is already set.
export function scheduleActions(task: HQTask, dates: Calendar, setDue: (day: string | null) => void, choose: () => void): Action[] {
  const due = dates.day(task.due)
  return [
    ...[
      { label: uiText("Today"), icon: Sun, day: dates.today },
      { label: uiText("Tomorrow"), icon: Sunrise, day: dates.tomorrow },
      { label: uiText("Next week"), icon: CalendarDays, day: offsetDate(dates.today, 7) },
    ].map(({ label, icon, day }) => ({
      label,
      icon,
      checked: due === day,
      disabled: due === day,
      hint: day === dates.today || day === dates.tomorrow ? undefined : dates.label(day),
      action: () => setDue(day),
    })),
    { label: uiText("Choose Date…"), icon: CalendarPlus, action: choose },
    ...(task.due ? [{ label: uiText("No Date"), icon: CalendarX, danger: true, action: () => setDue(null) }] : []),
  ]
}

export function TaskScheduleMenu({
  task,
  dates,
  dueText,
  disabled,
  schedule,
  setDue,
}: {
  task: HQTask
  dates: Calendar
  dueText: string
  disabled: boolean
  schedule: (day: string | null) => void
  setDue: (due: string) => void
}) {
  const [at, show] = useState<MenuPoint>()
  const [choosing, choose] = useState(false)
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
          items={scheduleActions(task, dates, schedule, () => choose(true))}
        />
      )}
      {choosing && (
        <TaskDateDialog
          task={task}
          dates={dates}
          set={setDue}
          close={() => {
            choose(false)
            trigger.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}
