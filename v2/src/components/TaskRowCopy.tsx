import { uiText } from '../shared/localization'
import { Flag } from 'lucide-react'
import type { HQTask } from '../shared/tasks'
import type { Bot } from '../shared/types'
import { Face } from './Face'

const status = { open: 'Open', working: 'Working', ready: 'Ready for you', needs_you: 'Needs you', done: 'Completed' }
const priority = ['None', 'High', 'Medium', 'Low']
export function TaskRowCopy({ task: t, description, face }: { task: HQTask; description: string; face?: Bot }) {
  const done = t.status === 'done'
  return <>
    <span className="sr-only">{uiText("Open")} </span>
    <span className="task-copy">
      <span className="task-name">{t.title}</span>
      {(description || (!done && (t.status_note || t.status !== 'open'))) && <small className="task-update">
        {face && <Face size={15} still bot={face} />}
        {description && <span className="task-meta">{description}</span>}
        {!done && (t.status_note || t.status !== 'open') && <span className={'task-status ' + t.status}>
          {t.status_note || status[t.status]}
        </span>}
      </small>}
    </span>
    {!done && !!t.priority && <Flag className={'task-priority level-' + t.priority} size={14} aria-label={priority[t.priority] + ' priority'} />}
  </>
}
