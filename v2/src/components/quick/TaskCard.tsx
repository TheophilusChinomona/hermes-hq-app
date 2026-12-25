import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { refreshTaskReminders } from '../TaskReminders'
import { useResource, Button, Feedback } from '../ui'
import type { QuickAction } from '../../shared/quickActions'
import type { HQTask } from '../../shared/tasks'
import { gatewayScope } from '../../sessionReads'
import { errorText } from '../../shared/identity'
import { noteList } from '../../moreDetails'
import { get, navigate, toast, useHQ } from '../../store'
import { taskCalendar } from '../../shared/taskSchedule'
import { taskGroups } from '../../shared/taskViews'
import { Choices } from './FavoriteFields'
import { verifyFavorite } from './launch'
import { favoriteSize } from './targets'
import { goalKept } from '../../goalMemory'
import { goalProgress, quickTaskFields, taskTarget, waitingOnYou } from './taskModel'

type Props = { a: QuickAction; tick: number; refresh: () => void; close?: () => void }

const here = () => gatewayScope(get().host, get().gatewayTabs?.id)

export function TaskCard({ a, tick, refresh, close }: Props) {
  const online = useHQ(s => s.status === 'online')
  const writable = useHQ(s => !s.host?.readOnly) && online
  const bots = useHQ(s => s.bots).filter(b => !b.members && !b.hidden)
  const { timezone, language } = useHQ(s => s.prefs)
  const calendar = taskCalendar(language, timezone)
  const { value, error, loading, reload } = useResource(() => window.hq.call('tasks', { profile: 'default' }), [tick, online], true)
  useEffect(() => { if (value) noteList({ tasks: value.enabled === false ? undefined : value.tasks }) }, [value])
  const [draft, change] = useState('')
  const [assignee, assign] = useState<string>()
  const [together, share] = useState(false)
  const [listId, choose] = useState<string>()
  const [busy, working] = useState(false)
  const pending = useRef(false)
  const [failure, fail] = useState('')
  useEffect(() => {
    assign(undefined)
    choose(undefined)
    share(false)
    fail('')
  }, [a.bot, a.taskView])
  const add = a.kind === 'add-task'
  const goal = a.kind === 'goal' ? (a.goalId ? value?.goals?.find(g => g.id === a.goalId) :
    value?.goals?.find(g => g.status === 'active')) : undefined
  const target = value && taskTarget(a, value)
  const view = target?.view || 'all'
  const section = listId ?? target?.section ?? ''
  const bot = assignee ?? a.bot ?? ''
  const disabled = busy || !writable || loading
  async function save(task?: HQTask) {
    if (pending.current || disabled || !task && !draft.trim()) return
    pending.current = true
    working(true)
    fail('')
    try {
      verifyFavorite(a)
      if (task) {
        await window.hq.call('taskUpdate', { profile: 'default', timezone, id: task.id, rev: task.rev,
          fields: { status: task.status === 'done' ? 'open' : 'done' } })
      } else {
        // The list can be removed while the person is typing. Check the live
        // revision and ownership before a create, which has no task revision.
        const latest = await window.hq.call('tasks', { profile: 'default' })
        verifyFavorite(a)
        const live = taskTarget(a, latest)
        if (!live || live.view !== view) throw Error('The selected list changed. Check it before adding a task.')
        if (get().status !== 'online' || get().host?.readOnly) throw Error('Reconnect to a writable gateway first.')
        const profiles = get().bots.filter(b => !b.hidden && !b.members).map(b => b.id)
        const fields = quickTaskFields(draft, bot, section, view, latest, profiles, calendar, together)
        const gateway = here()
        const saved = await window.hq.call('taskCreate', { profile: 'default', fields })
        change('')
        if (saved.queued) toast('Task queued. It will sync when connected.')
        else toast(uiText('Added “%@”').replace('%@', () => saved.title), { label: uiText('Undo'), run: () => void undoAdd(saved, gateway) })
      }
      refreshTaskReminders()
      refresh()
      if (!task) close?.()
    } catch (e) { fail(errorText(e)); reload() }
    finally { pending.current = false; working(false) }
  }

  // The notice outlives the card, so its result is a notice too.
  async function undoAdd(task: HQTask, gateway: string) {
    try {
      if (here() !== gateway) throw Error('The gateway changed. Refresh and try again.')
      await window.hq.call('taskChange', { profile: 'default', change: { kind: 'delete', items: [{ id: task.id, rev: task.rev }] } })
      toast('Task removed')
      refreshTaskReminders()
      refresh()
    } catch (e) { toast(e) }
  }

  if (!value) return <Feedback error={error} loading={loading} reload={reload} />
  if (value.enabled === false) return <small>{uiText("Tasks is turned off on this gateway.")}</small>
  if (a.kind === 'goal' && !goal) return <p>{a.goalId ? 'This goal is unavailable.' : 'No active goal.'}</p>
  if (!target && (add || a.kind === 'tasks')) return <>
    <p role="alert">{a.taskViewName || a.taskView || 'This task list'} is unavailable. Choose another list in Edit.</p>
    <button className="link" onClick={reload}>{uiText("Refresh lists")}</button>
  </>
  const goalInfo = goal && goalProgress(goal, value, calendar, Date.now(), goalKept()[goal.id])
  const name = (profile: string) => bots.find(b => b.id === profile)?.name || profile
  const size = favoriteSize(a)
  const limit = size === 'large' || size === 'extra-large' ? 8 : size === 'small' ? 2 : 4
  const visible = add ? [] : goalInfo ? goalInfo.next ? [goalInfo.next] : [] :
    a.kind === 'needs-you' ? value.tasks.filter(waitingOnYou) :
    taskGroups(value, view, '', calendar, name).flatMap(group => group.rows)
      .filter(t => view === 'all' || view === 'logbook' || t.status !== 'done')
  const assigneeRequired = view === 'bots'
  const invalidOwner = bot ? view === 'mine' || !bots.some(b => b.id === bot) : assigneeRequired
  const invalidList = section && !value.sections?.some(s => s.id === section)
  return <>
    {a.kind === 'tasks' && <small>{target?.label} · {visible.length}</small>}
    {goal && goalInfo && <>
      <strong>{goal.title}</strong>
      {goalInfo.fraction !== undefined && <progress aria-label={uiText("Goal progress")} max={1} value={goalInfo.fraction} />}
      <small>{goalInfo.line} · {goal.status}{goalInfo.due && ' · Due ' + goalInfo.due}</small>
      {goalInfo.pace && <strong className={goalInfo.pace.endsWith('late') ? 'qa-late' : undefined}>{goalInfo.pace}</strong>}
      {goalInfo.stall && <small className="qa-stall">{goalInfo.stall}</small>}
      {(goal.lead || goal.helpers.length > 0) && <small>{[goal.lead && 'Led by ' + name(goal.lead),
        ...goal.helpers.map(name)].filter(Boolean).join(' · ')}</small>}
      {size !== 'small' && <p>{goal.stands || goal.milestones.find(m => !m.done)?.title || goal.why}</p>}
      {goalInfo.plan && <button className="link" onClick={() => navigate('tasks', 'default', undefined, 'suggestions')}>
        {uiText("Plan waiting for review")}</button>}
      {goalInfo.next && <small>{uiText("Next task")}</small>}
    </>}
    {visible.slice(0, limit).map(t => <div className="qa-task" key={t.id}>
      <input type="checkbox" aria-label={'Complete ' + t.title} disabled={disabled || t.status === 'working'}
        checked={t.status === 'done'} onChange={() => void save(t)} />
      <button onClick={() => navigate('tasks', 'default', t.id, view)}>{t.title}
        {t.bot && t.who !== 'me' && <small>{t.who === 'together' ? uiText("With") + " " : ''}{name(t.bot)}</small>}
        {t.status !== 'done' && t.due && calendar.day(t.due) && calendar.day(t.due) < calendar.today &&
          <small className="qa-late">{uiText("Overdue ·")} {calendar.label(t.due)}</small>}
        {a.flag && t.notes && <small>{t.notes}</small>}{t.status_note && <small>{t.status_note}</small>}</button>
    </div>)}
    {!visible.length && !add && !goal && <small>{a.kind === 'needs-you' ? uiText("No tasks need a reply.") :
      view === 'logbook' ? uiText("No completed tasks.") : uiText("No open tasks.")}</small>}
    {(a.kind === 'tasks' || add) && view !== 'logbook' &&
      <form className="qa-entry" onSubmit={e => { e.preventDefault(); void save() }}>
        <div className="qa-buttons">
          <input data-focus={add || undefined} aria-label={uiText("Task title")} placeholder={uiText("Add a task")} value={draft}
            disabled={busy} onChange={e => change(e.target.value)} />
          <Button label={uiText("Add task")} icon={Plus} onClick={() => void save()}
            disabled={disabled || !draft.trim() || !!invalidList || invalidOwner} />
        </div>
        <div className="qa-assignment">
          {(view !== 'mine' || !!bot) && <Choices label={uiText("Assignee")} empty={assigneeRequired ? uiText("Choose a Bot") : uiText("Me")} value={bot}
            items={view === 'mine' ? [] : bots.map(b => [b.id, b.name + ' · @' + b.id])}
            disabled={busy} change={id => { assign(id); share(false) }} />}
          <Choices label={uiText("List")} value={section} empty={uiText("No list")} disabled={busy}
            items={(value.sections || []).map(s => [s.id, s.name])} change={choose} />
        </div>
        {bot && view !== 'bots' && view !== 'mine' && <label className="qa-toggle"><input type="checkbox" checked={together}
          disabled={busy} onChange={e => share(e.target.checked)} />{uiText("Work together")}</label>}
        {invalidList && <small role="alert">{uiText("This list is unavailable. Choose another list.")}</small>}
        {bot && <small>{invalidOwner ? 'Choose an available assignee for this view.' : 'Assigning this task won’t send a message.'}</small>}
      </form>}
    {!add && <button className="link" onClick={() => navigate('tasks', 'default', undefined, goal ? 'goals' : view)}>
      {goal ? uiText("Open Goals") : uiText("Open Tasks")}{visible.length > limit ? ' · ' + visible.length : ''}</button>}
    {(failure || error) && <p className="error" role="alert">{errorWords(failure || error)}</p>}
  </>
}
