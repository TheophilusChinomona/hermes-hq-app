import { uiText } from '../shared/localization'
import { useLayoutEffect, useRef, Fragment } from 'react'
import {
  Bot,
  CalendarDays,
  CheckCheck,
  Inbox,
  List,
  ListChecks,
  Plus,
  Sparkles,
  Sun,
  Target,
  type LucideIcon,
} from 'lucide-react'
import { ViewMenu, type Action } from './ui'
import { swatches } from '../shared/types'
import { workIcons } from './WorkSymbols'
import { taskTones } from '../icons/catalog'
import type { TaskList } from '../shared/tasks'
import type { TaskView } from '../shared/taskViews'

const views: [Exclude<TaskView, `list:${string}`>, string, LucideIcon][] = [
  ['today', 'Today', Sun],
  ['upcoming', 'Upcoming', CalendarDays],
  ['inbox', 'Inbox', Inbox],
  ['bots', 'Bots', Bot],
  ['all', 'All', ListChecks],
  ['logbook', 'Logbook', CheckCheck],
]
const colors = new Map(Object.entries(swatches).map(([name, color]) => [name.toLowerCase(), color]))

export function viewTitle(view: TaskView) {
  return views.find(([key]) => key === view)?.[1]
}

export function TaskNavigation({
  list,
  heading,
  active,
  busy,
  pending,
  switchView,
  launch,
  newList,
}: {
  list: TaskList
  heading?: string
  active?: TaskView
  busy: boolean
  pending: boolean
  switchView: (view: TaskView) => void
  launch: (panel: 'goals' | 'suggestions') => void
  newList?: () => void
}) {
  const nav = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const rail = nav.current
    const button = rail?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!rail || !button) return
    if (
      button.offsetTop < rail.scrollTop ||
      button.offsetTop + button.offsetHeight > rail.scrollTop + rail.clientHeight
    )
      rail.scrollTop = button.offsetTop - 8
  }, [active, list.sections, heading])

  const counts = new Map<string, number>()
  for (const task of list.tasks) {
    if (task.section && task.status !== 'done') counts.set(task.section, (counts.get(task.section) || 0) + 1)
  }
  type Item = Action & { key: string }
  function item(key: TaskView, label: string, leading: Action['leading'], count = 0): Item {
    return {
      key,
      label,
      checked: active === key,
      disabled: busy,
      leading,
      hint: count > 0 ? String(count) : undefined,
      action: () => switchView(key),
    }
  }
  const lists: Item[] = (list.sections ?? []).map((l) => {
    const Icon = workIcons.get(l.icon || '') || List
    return item(
      `list:${l.id}`,
      l.name,
      <Icon size={17} style={{ color: colors.get(l.color || '') }} />,
      counts.get(l.id),
    )
  })
  if (list.sections && newList)
    lists.push({
      key: 'new',
      label: uiText("New list"),
      leading: <Plus size={17} />,
      disabled: pending || list.sections.length >= 50,
      action: newList,
    })
  const planning: Item[] = []
  if (list.goals && list.settings?.goals)
    planning.push({
      key: 'goals',
      label: uiText("Goals"),
      leading: <Target size={17} data-hq-tone={taskTones.goals} />,
      disabled: pending,
      action: () => launch('goals'),
    })
  if (list.ideas || list.offers?.length)
    planning.push({
      key: 'suggestions',
      label: uiText("Suggestions"),
      hint: list.ideas?.length ? String(list.ideas.length) : undefined,
      leading: <Sparkles size={17} data-hq-tone={taskTones.suggested} />,
      disabled: pending,
      action: () => launch('suggestions'),
    })
  const groups = [
    {
      title: '',
      items: views.map(([key, label, Icon]) =>
        item(key, label, <Icon size={17} data-hq-tone={taskTones[key]} />),
      ),
    },
    { title: 'My lists', items: lists },
    { title: 'Planning', items: planning },
  ].filter((group) => group.items.length)
  if (heading) {
    const items = groups.flatMap(({ title, items }) =>
      items.map((entry, index) => ({ ...entry, divider: !!title && index === 0 })),
    )
    return <ViewMenu as="span" label={uiText("Task views")} title={heading} items={items} />
  }
  return (
    <div className="tasks-views" ref={nav} role="group" aria-label={uiText("Task views")}>
      {groups.map(({ title, items }) => (
        <Fragment key={title}>
          {title && <h3>{title}</h3>}
          {items.map(({ key, label, leading, hint, checked, disabled, action }) => (
            <button
              key={key}
              title={label}
              aria-label={label}
              aria-pressed={checked}
              className={key === 'new' ? 'new-task-list' : undefined}
              disabled={disabled}
              onClick={action}
            >
              {leading}
              <span className="ellipsis">{label}</span>
              {hint && <small aria-hidden>{hint}</small>}
            </button>
          ))}
        </Fragment>
      ))}
    </div>
  )
}
