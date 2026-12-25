import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { ArrowUpRight, Circle, CircleCheck, CircleMinus, Ellipsis, Flag, Plus } from 'lucide-react'
import { uiText } from '../shared/localization'
import { doneOf, goalGroups } from '../shared/goalChat'
import { goalFields } from '../shared/taskEdits'
import type { Calendar } from '../shared/taskSchedule'
import type { HQTask, ListedGoal, TaskFields } from '../shared/tasks'
import type { Bot } from '../shared/types'
import { TaskRowCopy } from './TaskRowCopy'
import { anchor, Button, keyboardContext, Menu, menuGroups, Section, type Action, type MenuPoint } from './ui'

export type GoalTaskHost = {
  /** Saves a new task and says whether it was kept. */
  add: (fields: TaskFields) => Promise<boolean>
  patch: (task: HQTask, fields: TaskFields) => void
  toggle: (task: HQTask) => void
  open: (task: HQTask) => void
}

// A goal's tasks, each under its milestone, then those under none.
export function GoalTasks({
  goal,
  tasks,
  bots,
  dates,
  busy,
  hold,
  readOnly,
  host,
  typing,
  start: asked,
}: {
  goal: ListedGoal
  tasks: HQTask[]
  bots: Bot[]
  dates: Calendar
  busy: boolean
  /** The goal has unsaved changes, or this copy of it is old. Save or reload it before completing its tasks. */
  hold: boolean
  readOnly: boolean
  host: GoalTaskHost
  /** A half-typed task waits in the field. */
  typing: (on: boolean) => void
  /** Opens Add a Task under this milestone, or under none. A new object asks again. */
  start?: { milestone: string }
}) {
  const [menu, show] = useState<{ id: string; at: MenuPoint }>()
  const [spot, choose] = useState<string>()
  const [title, write] = useState('')
  const [saving, wait] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const { milestones, loose } = goalGroups(goal, tasks)
  const plain = !goal.milestones.length
  const chosen = tasks.find((t) => t.id === menu?.id)

  function edit(text: string) {
    write(text)
    typing(!!text.trim())
  }
  useEffect(() => {
    if (asked) choose(asked.milestone)
  }, [asked])
  // Once the field is drawn, wherever it was asked for.
  useEffect(() => {
    if (spot !== undefined) field.current?.focus()
  }, [spot, asked])
  async function add(milestone: string) {
    const clean = title.trim()
    if (!clean || saving || busy) return
    wait(true)
    try {
      // The words are saved as typed. The field stays open for the next task.
      if (await host.add({ title: clean, who: 'me', goal: goal.id, ...(milestone && { milestone }) }))
        edit('')
    } finally {
      wait(false)
      field.current?.focus()
    }
  }
  function actions(task: HQTask): Action[] {
    const place = (milestone: string | null) => {
      const fields = goalFields(task, goal.id, milestone, [goal])
      if (fields) host.patch(task, fields)
    }
    const done = task.status === 'done'
    const known = goal.milestones.some((m) => m.id === task.milestone)
    return menuGroups(
      [
        { label: uiText('Open Task'), icon: ArrowUpRight, action: () => host.open(task) },
        ...(readOnly
          ? []
          : [
              {
                label: done ? uiText('Mark Not Done') : uiText('Mark Done'),
                icon: done ? Circle : CircleCheck,
                disabled: busy || hold,
                action: () => host.toggle(task),
              },
            ]),
      ],
      readOnly
        ? []
        : [
            ...(plain
              ? []
              : [
                  {
                    label: uiText('Milestone'),
                    icon: Flag,
                    disabled: busy,
                    sub: [
                      {
                        label: uiText('No Milestone'),
                        checked: !known,
                        choice: 'radio' as const,
                        action: () => place(null),
                      },
                      ...goal.milestones
                        .filter((m) => !m.done || m.id === task.milestone)
                        .map((m): Action => ({
                          label: m.title,
                          checked: m.id === task.milestone,
                          choice: 'radio',
                          action: () => place(m.id),
                        })),
                    ],
                  },
                ]),
            {
              label: uiText('Remove from Goal'),
              icon: CircleMinus,
              disabled: busy,
              action: () => host.patch(task, { goal: null, milestone: null }),
            },
          ],
    )
  }
  const row = (task: HQTask) => {
    const done = task.status === 'done'
    const face = task.who === 'me' ? undefined : bots.find((b) => b.id === (task.bot || 'default'))
    return (
      <div
        key={task.id}
        className={'task-row' + (done ? ' completed' : '')}
        onContextMenu={(event: MouseEvent<HTMLElement>) => {
          event.preventDefault()
          show({ id: task.id, at: { x: event.clientX, y: event.clientY } })
        }}
      >
        <Button
          icon={done ? CircleCheck : Circle}
          size={20}
          plain
          disabled={busy || hold || readOnly}
          label={(done ? 'Reopen ' : 'Complete ') + task.title}
          onClick={() => host.toggle(task)}
        />
        <button type="button" data-task={task.id} onKeyDown={keyboardContext} onClick={() => host.open(task)}>
          <TaskRowCopy
            task={task}
            face={face}
            description={[face?.name, dates.label(task.due)].filter(Boolean).join(' · ')}
          />
        </button>
        <Button
          icon={Ellipsis}
          plain
          label={uiText('Options for %@').replace('%@', () => task.title)}
          aria-haspopup="menu"
          aria-expanded={menu?.id === task.id}
          onClick={(event) => show(menu ? undefined : { id: task.id, at: anchor(event, false, true) })}
        />
      </div>
    )
  }
  // What is left comes first.
  const rows = (list: HQTask[]) =>
    [...list.filter((t) => t.status !== 'done'), ...list.filter((t) => t.status === 'done')].map(row)
  const adder = (milestone: string, name: string) =>
    readOnly ? null : spot === milestone ? (
      <form
        className="task-quick"
        onSubmit={(event) => {
          event.preventDefault()
          void add(milestone)
        }}
      >
        <input
          ref={field}
          className="field"
          maxLength={200}
          value={title}
          readOnly={saving}
          aria-label={uiText('Add a Task') + (name ? ' · ' + name : '')}
          placeholder={uiText('Add a Task')}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            edit('')
            choose(undefined)
          }}
        />
        <button className="primary" disabled={!title.trim() || saving || busy}>
          {uiText('Add task')}
        </button>
      </form>
    ) : (
      <button
        type="button"
        className="row"
        onClick={() => choose(milestone)}
        aria-label={uiText('Add a Task') + (name ? ' · ' + name : '')}
      >
        <Plus size={17} />
        <span className="row-body">
          <span>{uiText('Add a Task')}</span>
        </span>
      </button>
    )
  return (
    <>
      {milestones.map(({ milestone, tasks }) => (
        <Section
          key={milestone.id}
          className="task-group"
          title={
            <>
              <span>{milestone.title}</span>{' '}
              <small>
                {[milestone.done && uiText('Done'), dates.label(milestone.due), doneOf(tasks)]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </>
          }
        >
          {rows(tasks)}
          {!milestone.done
            ? adder(milestone.id, milestone.title)
            : !tasks.length && <div className="row muted">{uiText('No tasks')}</div>}
        </Section>
      ))}
      <Section
        className="task-group"
        title={
          <>
            <span>{plain ? uiText('Tasks') : uiText('No Milestone')}</span>{' '}
            <small>{plain ? doneOf(loose) : loose.filter((t) => t.status !== 'done').length || ''}</small>
          </>
        }
      >
        {rows(loose)}
        {adder('', '')}
        {readOnly && !loose.length && <div className="row muted">{uiText('No tasks')}</div>}
      </Section>
      {menu && chosen && <Menu at={menu.at} items={actions(chosen)} close={() => show(undefined)} />}
    </>
  )
}
