import { uiText } from '../shared/localization'
import { toast } from '../store'
import { useId, useState } from 'react'
import type { TaskFields, TaskList, HQTask } from '../shared/tasks'
import type { Calendar } from '../shared/taskSchedule'
import { validDay } from '../shared/taskActions'
import { taskPosition } from '../shared/taskViews'
import type { ApplyTaskChange } from './TaskTools'

const newList = ':new'

export function TaskSelection({
  items,
  list,
  dates,
  busy,
  apply,
  createList,
  close,
}: {
  items: HQTask[]
  list: TaskList
  dates: Calendar
  busy: boolean
  apply: ApplyTaskChange
  /** Makes a list and returns its id. A refusal is explained on the page. */
  createList: (name: string) => Promise<string | undefined>
  close: () => void
}) {
  const [chosen, select] = useState('')
  const overdue = items.length > 0 && items.every((item) => item.due && dates.day(item.due) < dates.today)
  const action = chosen || (overdue ? 'date' : 'complete')
  const [moveTo, move] = useState('')
  const [listName, nameList] = useState('')
  const making = action === 'move' && moveTo === newList
  const [priority, assign] = useState(0)
  const [date, schedule] = useState(dates.tomorrow)
  const messageId = useId()
  const [conflict, setConflict] = useState<string>()
  const blocked = items.find((t) => t.id === conflict)
  // Tasks replaces the selection on each toggle. Returning to the same IDs
  // must still require a fresh confirmation, without resetting the action.
  const [confirmed, setConfirm] = useState<HQTask[]>()
  const confirm = confirmed === items
  async function save() {
    if (busy || !items.length) return
    if (action === 'delete') {
      if (!confirm) {
        setConfirm(items)
        return
      }
      if (await apply({ kind: 'delete', items: items.map(({ id, rev }) => ({ id, rev })) }, 'Tasks removed'))
        close()
      return
    }
    let section = moveTo || null
    if (making) {
      // The list stays when the move fails, and a second try uses it.
      const made = await createList(listName.trim())
      if (!made) return
      section = made
      move(made)
      nameList('')
    }
    // After what the list already holds, in the order shown.
    let position = Math.max(0, ...list.tasks.filter((t) => (t.section || null) === section && !items.some((item) => item.id === t.id))
      .map(taskPosition)) || Date.now() / 1000
    const changes = []
    for (const { id, rev, due, status } of items) {
      let fields: TaskFields
      if (action === 'date') {
        // Two instants can share a clock time on a fall-back day. Keep
        // the original instant if it's already on the requested day.
        try {
          fields = { due: due && dates.day(due) === date ? due : dates.stamp(date, dates.time(due)) }
        } catch {
          setConflict(id)
          return
        }
      } else if (action === 'move') fields = { section, position: ++position }
      else if (action === 'undate') {
        if (!due) continue
        fields = { due: null }
      }
      else if (action === 'priority') fields = { priority }
      else {
        if (action === 'open' ? status !== 'done' : status === 'done') continue
        fields = { status: action === 'complete' ? 'done' : 'open' }
      }
      changes.push({ id, rev, fields })
    }
    if (!changes.length)
      return toast(action === 'undate' ? uiText("Select tasks with a due date.")
        : action === 'open' ? 'Select completed tasks to reopen.' : 'Select open tasks to complete.')
    if (await apply({ kind: 'batch', items: changes }, action === 'undate' ? uiText(changes.length === 1 ? "Cleared due date" : "Cleared due dates") : 'Tasks updated',
      making ? uiText("The list was made, but the tasks didn’t move.") : '')) close()
  }
  return (
    <div className="task-panel">
      <div className="task-inline">
        <strong>{items.length} {uiText("selected")}</strong>
        <select
          className="field"
          aria-label={uiText("Bulk action")}
          disabled={busy}
          value={action}
          onChange={(e) => {
            select(e.target.value)
            setConfirm(undefined)
            setConflict(undefined)
          }}
        >
          <option value="complete">{uiText("Complete")}</option>
          <option value="open">{uiText("Reopen")}</option>
          <option value="date">{uiText("Reschedule")}</option>
          {(action === 'undate' || items.some((item) => item.due)) && <option value="undate">{uiText("No Date")}</option>}
          {list.fields && <option value="priority">{uiText("Change priority")}</option>}
          {list.sections && <option value="move">{uiText("Move to list")}</option>}
          <option value="delete">{uiText("Delete")}</option>
        </select>
        {action === 'date' && (
          <input
            className="field"
            type="date"
            aria-label={uiText("Reschedule to")}
            aria-invalid={!!blocked}
            aria-describedby={blocked ? messageId : undefined}
            disabled={busy}
            value={date}
            onChange={(e) => {
              select('date')
              schedule(e.target.value)
              setConflict(undefined)
            }}
          />
        )}
        {action === 'priority' && (
          <select
            className="field"
            value={priority}
            aria-label={uiText("New priority")}
            onChange={(e) => assign(Number(e.target.value))}
          >
            {['None', 'High', 'Medium', 'Low'].map((key, i) => (
              <option key={i} value={i}>
                {key}
              </option>
            ))}
          </select>
        )}
        {action === 'move' && (
          <select
            className="field"
            value={moveTo}
            aria-label={uiText("Move to list")}
            onChange={(e) => move(e.target.value)}
          >
            <option value="">{uiText("No list")}</option>
            {list.sections?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value={newList} disabled={(list.sections?.length ?? 0) >= 50}>{uiText("New List…")}</option>
          </select>
        )}
        {making && (
          <input
            className="field"
            autoFocus
            aria-label={uiText("List name")}
            placeholder={uiText("List name")}
            maxLength={60}
            disabled={busy}
            value={listName}
            onChange={(e) => nameList(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !listName.trim()) return
              e.preventDefault()
              void save().catch(toast)
            }}
          />
        )}
        {confirm && (
          <span role="alert">{uiText("Permanently remove the selected tasks and their attached files from HQ?")}</span>
        )}
        <button type="button" disabled={busy} className="secondary" onClick={close}>
          {uiText("Cancel")}
        </button>
        <button
          type="button"
          disabled={busy || !items.length || (action === 'date' && !validDay(date)) || (making && !listName.trim())}
          className="primary"
          onClick={() => void save().catch(toast)}
        >
          {confirm ? uiText("Delete selected tasks") : uiText("Apply")}
        </button>
      </div>
      {blocked && (
        <p role="alert" id={messageId}>
          The clock change skips {dates.timeLabel(blocked.due)} for “{blocked.title}”. Choose another day or
          edit the task’s due time.
        </p>
      )}
    </div>
  )
}
