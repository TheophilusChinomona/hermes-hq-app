import { computerText } from '../computerText'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useState } from 'react'
import type { HQTask } from '../shared/tasks'
import type { Calendar } from '../shared/taskSchedule'
import { errorText } from '../shared/identity'
import { DateField } from './TaskTools'
import { Dialog } from './ui'

// Choose any day, with or without a time. Setting a date never touches the
// repeat, reminder or start day.
export function TaskDateDialog({
  task,
  dates,
  close,
  set,
}: {
  task: HQTask
  dates: Calendar
  close: () => void
  set: (due: string) => void
}) {
  const [day, pick] = useState(dates.day(task.due) || dates.today)
  const [time, clock] = useState(dates.time(task.due))
  const [error, fail] = useState('')
  const alerts = task.who !== 'bot'
  return (
    <Dialog
      label={uiText('Due')}
      header
      onClose={close}
      footer={
        <>
          <button type="button" className="secondary" onClick={close}>
            {uiText('Cancel')}
          </button>
          <button type="submit" form="task-date" className="primary" disabled={!day}>
            {uiText('Set date')}
          </button>
        </>
      }
    >
      <form
        id="task-date"
        className="dialog-body task-date"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            set(dates.stamp(day, time))
            close()
          } catch (problem) {
            fail(errorText(problem))
          }
        }}
      >
        <label>
          {uiText('Day')}
          <DateField value={day} change={pick} focus />
        </label>
        <label className="task-date-time">
          <input type="checkbox" checked={!!time} onChange={(e) => clock(e.target.checked ? '09:00' : '')} />
          {uiText('Time')}
        </label>
        {time && (
          <label>
            {uiText('At')}
            <input
              type="time"
              className="field"
              required
              value={time}
              onChange={(e) => e.target.value && clock(e.target.value)}
            />
          </label>
        )}
        {alerts && (
          <p className="hint">
            {time
              ? computerText('This Mac reminds you at that time.')
              : computerText('This Mac reminds you at 9 AM that day.')}
          </p>
        )}
        {error && (
          <p role="alert" className="danger">
            {errorWords(error)}
          </p>
        )}
      </form>
    </Dialog>
  )
}
