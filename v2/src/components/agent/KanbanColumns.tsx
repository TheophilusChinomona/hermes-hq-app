import { useMemo } from 'react'
import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CirclePause,
  Clock3,
  Columns3,
  Eye,
  UserRound,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { pretty, type TaskInfo } from '../../shared/agent'
import { useHQ } from '../../store'
import { Face } from '../Face'
import { Select } from '../ui'
import { AgentSearch } from './Config'
import './kanban.css'

// Keep the four normal stages in view. Hermes can also return workflow-specific stages.
const stages = new Map<string, LucideIcon>([
  ['triage', CircleDashed],
  ['todo', Circle],
  ['scheduled', Clock3],
  ['ready', CircleDashed],
  ['running', CircleDot],
  ['blocked', CirclePause],
  ['review', Eye],
  ['done', CircleCheck],
])
const empty = new Map([
  ['ready', 'No tasks ready to run'],
  ['running', 'No tasks running'],
  ['blocked', 'No blocked tasks'],
  ['done', 'No completed tasks yet'],
])

type Props = {
  archived?: boolean
  tasks: TaskInfo[]
  filtered: TaskInfo[]
  query: string
  search: (q: string) => void
  assignee: string
  filter: (id: string) => void
  reset: () => void
  open: (id: string) => void
}

export function KanbanColumns({
  archived,
  tasks,
  filtered,
  query,
  search,
  assignee,
  filter,
  reset,
  open,
}: Props) {
  const bots = useHQ((s) => s.bots)
  const byID = useMemo(() => new Map(bots.filter((b) => !b.members).map((b) => [b.id, b])), [bots])
  const options: [string, string][] = useMemo(() => {
    const assignees = new Set(tasks.map((row) => row.assignee).filter((id): id is string => !!id))
    if (assignee && assignee !== '-') assignees.add(assignee)
    return [
      ['', 'All assignees'],
      ['-', 'Unassigned'],
      ...Array.from(assignees)
        .sort()
        .map((id): [string, string] => [id, byID.get(id)?.name || '@' + id]),
    ]
  }, [tasks, assignee, byID])
  const { columns, statuses } = useMemo(() => {
    const cols = new Map<string, TaskInfo[]>()
    for (const task of filtered) {
      const column = cols.get(task.status)
      if (column) column.push(task)
      else cols.set(task.status, [task])
    }
    const list = archived
      ? ['archived']
      : [...new Set([...stages.keys(), ...cols.keys()])].filter(
          (status) => empty.has(status) || cols.has(status),
        )
    return { columns: cols, statuses: list }
  }, [filtered, archived])
  const searching = !!(query || assignee)
  return (
    <>
      <div className="agent-filters kanban-filters">
        <AgentSearch label="Search this board" value={query} change={search} />
        <Select label="Filter by assignee" value={assignee} change={filter} options={options} />
        <small title="Boards are shared across Hermes profiles on this Mac">
          <UsersRound size={14} /> Shared board
        </small>
      </div>
      {!filtered.length ? (
        <div className="agent-empty" role="status">
          <Columns3 size={24} />
          {searching ? (
            <>
              No matching tasks.
              <button className="secondary" onClick={reset}>
                Clear filters
              </button>
            </>
          ) : (
            <>
              {archived ? 'No archived tasks.' : 'No tasks here yet. Choose New task to add one for review.'}
            </>
          )}
        </div>
      ) : (
        <div className="kanban-columns" role="region" aria-label="Kanban columns">
          {statuses.map((status) => {
            const Icon = stages.get(status) || Circle
            const rows = columns.get(status) || []
            return (
              <section className="kanban-column" key={status} data-status={status}>
                <h3>
                  <Icon size={16} />
                  {pretty(status)}
                  <span>{rows.length}</span>
                </h3>
                {!rows.length && <p>{searching ? 'No matches' : empty.get(status)}</p>}
                {rows.map((row) => {
                  const bot = row.assignee && byID.get(row.assignee)
                  const name = bot ? bot.name : row.assignee ? '@' + row.assignee : 'Unassigned'
                  return (
                    <button
                      key={row.id}
                      id={'kanban-task-' + row.id}
                      className="kanban-card"
                      onClick={(event) => {
                        event.currentTarget.closest('.agent-scroll')?.scrollTo(0, 0)
                        open(row.id)
                      }}
                    >
                      <span className="kanban-title">{row.title}</span>
                      {row.body && <span className="kanban-body">{row.body}</span>}
                      <span className="kanban-meta">
                        {bot ? <Face bot={bot} size={20} still /> : <UserRound size={16} />}
                        <span title={row.assignee ? '@' + row.assignee : undefined}>{name}</span>
                        <span>Priority {row.priority}</span>
                      </span>
                    </button>
                  )
                })}
              </section>
            )
          })}
        </div>
      )}
    </>
  )
}
