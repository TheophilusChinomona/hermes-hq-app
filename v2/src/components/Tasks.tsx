import { uiText } from '../shared/localization'
import { PageActionField } from './PageActionField'
import { placeTone } from '../icons/catalog'
import { createPortal } from 'react-dom'
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Settings2,
  ListFilter,
  PanelLeft,
  ListChecks,
  Reply,
  Circle,
  CircleCheck,
  ClipboardCheck,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { errorText } from '../shared/identity'
import { taskChatTarget, taskRequest, taskWatcher, type HQTask, type TaskDocumentInput, type TaskFields } from '../shared/tasks'
import { taskCalendar, quickTask } from '../shared/taskSchedule'
import { repeatLabel, type TaskChange, type TaskSection } from '../shared/taskActions'
import { TaskGoals } from './TaskGoals'
import { refreshTaskReminders } from './TaskReminders'
import { TaskSelection } from './TaskSelection'
import {
  TaskDates,
  TaskResults,
  TaskLists,
  TaskSettings,
  Suggestions,
  TaskWeek,
  move,
  Reorder,
} from './TaskTools'
import { taskDay, taskGroups, taskPosition, taskSummary, type TaskFilter, type TaskView } from '../shared/taskViews'
import { TaskNavigation, viewTitle } from './TaskNavigation'
import { useTaskOrder } from './TaskOrder'
import { useToday } from './useToday'
import { TaskScheduleMenu } from './TaskScheduleMenu'
import type { Bot } from '../shared/types'
import { useDetachAction } from '../utilityWindows'
import { get, set, modal, guardWorkspace, selectBot, sendTyped, setDraft, startDraft, toast, useHQ } from '../store'
import { TaskRowCopy } from './TaskRowCopy'
import { ReminderImport } from './ReminderImport'
import { anchor, Menu, menuGroups, type Action, type MenuPoint, Button, Feedback, Row, Section, Select, Spinner, useMedia, useResource } from './ui'
import './tasks.css'

const sortOptions: [string, string][] = [
  ['default', 'Default sort'],
  ['due', 'Due date'],
  ['priority', 'Priority'],
  ['added', 'Newest first'],
  ['title', 'Title'],
  ['position', 'Manual order'],
]
const priority = ['None', 'High', 'Medium', 'Low']
const status = {
  open: 'Open',
  working: 'Working',
  ready: 'Ready for you',
  needs_you: 'Needs you',
  done: 'Completed',
}
type Props = { showSearch: boolean; bot: Bot; titleSlot: HTMLSpanElement | null; protect: (kind?: string) => void }

export function Tasks(props: Props) {
  const unavailable = useHQ(s => s.host?.remoteTasks === false)
  // Retire the entire detail, including drafts and optimistic rows, when the
  // window loses its remote Tasks grant. Never leave stale actions visible.
  if (unavailable) return (
    <div className="tasks-empty" role="status">
      <h3>{uiText("Tasks isn’t available on this gateway")}</h3>
      <p>{uiText("Check the connection and make sure Tasks is enabled in the HQ add-on.")}</p>
    </div>
  )
  return <TaskWorkspace {...props} />
}

function TaskWorkspace({ bot, protect, titleSlot, showSearch }: Props) {
  const profile = bot.id
  const route = useHQ((s) => s.workspace)
  const editing = useHQ((s) => !!s.workEdit)
  const detach = useDetachAction({
    profile,
    view: { kind: 'tasks', task: route?.task, taskView: route?.taskView },
    disabled: editing,
  })
  const [menu, showMenu] = useState<MenuPoint>()
  const readOnly = useHQ(s => s.host?.readOnly)
  const mac = useHQ(s => s.host?.platform === 'darwin' && !s.host.readOnly && s.host.gatewayName === undefined)
  const remote = useHQ(s => s.host?.remoteTasks === true)
  const canChat = useHQ(s => !s.host?.readOnly && s.host?.engine !== 'openclaw')
  const sidebar = useHQ((s) => s.taskSidebar)
  const wide = useMedia('(min-width: 840px)')
  const bots = useHQ((s) => s.bots)
  const language = useHQ((s) => s.prefs.language)
  const zone = useHQ((s) => s.prefs.timezone)
  const roster = useMemo(() => new Map(bots.filter((b) => !b.members).map((b) => [b.id, b])), [bots])
  const name = useCallback((id: string) => roster.get(id)?.name || id, [roster])
  const data = useResource(() => window.hq.call('tasks', { profile }), [profile], true)
  const list = data.value
  const currentDay = useToday(zone)
  const dates = useMemo(() => taskCalendar(language, zone), [language, zone, list, currentDay])
  const { timezone } = dates
  const initial = get().workspace?.taskView
  const linkedPanel = initial === 'goals' || initial === 'suggestions' ? initial : undefined
  const [view, select] = useState<TaskFilter>(() =>
    initial === 'goals' || initial === 'suggestions' ? 'today' : initial ?? 'today')
  const [query, search] = useState('')
  const [waitingOnly, focusWaiting] = useState(false)
  const [tools, showTools] = useState(false)
  const [sort, sortBy] = useState('default')
  const [selectedBot, filterBot] = useState('')
  const [selectedTag, filterTag] = useState('')
  const [selectedPriority, filterPriority] = useState('')
  const [day, pickDay] = useState('')
  const [selection, choose] = useState<HQTask[]>()
  const [panel, setPanel] = useState<'settings' | 'suggestions' | 'goals' | 'list' | 'reminders' | undefined>(linkedPanel)
  const [editingList, setEditingList] = useState<{ section: TaskSection; rev: number }>()
  const [confirmDelete, remove] = useState(false)
  const [literal, keepLiteral] = useState(false)
  const linked = useHQ((s) => s.workspace?.task)

  const [current, edit] = useState<HQTask>()
  const [linkDraft,setLink]=useState('')
  const [listName, nameList] = useState<string>()
  const listing = listName !== undefined
  const [expanded, expand] = useState(false)
  const [fields, setFields] = useState<TaskFields>({})
  const [tagText, tags] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [completed, setCompleted] = useState<HQTask>()
  useEffect(() => {
    if (!completed || data.loading) return
    const timer = window.setTimeout(() => setCompleted(undefined), 6000)
    return () => window.clearTimeout(timer)
  }, [completed, data.loading])
  const title = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  // Move focus in the same commit as the editor or row, before the next key.
  const [focusTarget, requestFocus] = useState<{ id?: string }>()
  function focus(id?: string) {
    requestFocus({ id })
  }
  useLayoutEffect(() => {
    if (!focusTarget) return
    const { id } = focusTarget
    const row = id && root.current?.querySelector<HTMLButtonElement>('[data-task="' + CSS.escape(id) + '"]')
    if (row) row.focus()
    else title.current?.focus()
  }, [focusTarget])
  const dirty = !!listName || Object.keys(fields).length > 0 || tagText !== (current?.tags || []).join(', ')
  const pending = busy || data.loading || !list
  const lists = useMemo(() => list?.sections ?? [], [list])
  const listNames = useMemo(() => new Map(lists.map((l) => [l.id, l.name])), [lists])
  const activeView = view
  const section = lists.find((l) => 'list:' + l.id === activeView)
  // Keep the field synchronous. A superseded query need not sort and render
  // every task. Clear immediately on Escape, a view switch or a saved task.
  const deferred = useDeferredValue(query.trim())
  const term = query.trim() ? deferred : ''
  const updating = term !== query.trim()
  const searching = !!term
  const logbook = activeView === 'logbook' && !searching
  const upcoming = activeView === 'upcoming' && !searching
  const today = !searching && activeView === 'today'
  const filtered = useMemo(
    () =>
      (list?.tasks ?? []).filter(
        (t) =>
          (!selectedBot || (t.bot === selectedBot && t.who !== 'me')) &&
          (!selectedTag || t.tags?.includes(selectedTag)) &&
          (!selectedPriority || String(t.priority || 0) === selectedPriority),
      ),
    [list, selectedBot, selectedTag, selectedPriority],
  )
  const grouped = useMemo(
    () => (list ? taskGroups({ ...list, tasks: filtered }, activeView, term, dates, name, day) : []),
    [list, filtered, activeView, term, dates, name, day],
  )
  const summary = useMemo(() => taskSummary(grouped), [grouped])
  const canFocus = today && summary.waiting.length > 0
  useEffect(() => {
    if (!canFocus) focusWaiting(false)
  }, [canFocus])
  const groups = useMemo(() => {
    const visible: typeof grouped =
      canFocus && waitingOnly ? [{ label: 'Waiting on you', rows: summary.waiting }] : grouped
    if (logbook || sort === 'default') return visible
    return visible.map((group) => ({
      ...group,
      rows: [...group.rows].sort((a, b) =>
        sort === 'position'
          ? taskPosition(a) - taskPosition(b)
          : sort === 'priority'
            ? (a.priority || 4) - (b.priority || 4)
            : sort === 'added'
              ? (b.created_at || '').localeCompare(a.created_at || '')
              : sort === 'title'
                ? a.title.localeCompare(b.title)
                : (a.due || 'z').localeCompare(b.due || 'z'),
      ),
    }))
  }, [canFocus, waitingOnly, summary, grouped, logbook, sort])
  const tagOptions = useMemo(
    () =>
      tools
        ? [...new Set(list?.tasks.flatMap((t) => t.tags || []))].map((tag): [string, string] => [
            tag,
            '#' + tag,
          ])
        : [],
    [tools, list],
  )
  const proposed =
    !expanded && !literal && !listing
      ? quickTask(fields.title || '', dates, list?.fields, list?.repeats)
      : undefined

  const [invalidation, invalidate] = useState(0)
  const connected = useHQ(s => s.status === 'online')
  useEffect(() => {
    const refresh = () => invalidate(n => n + 1)
    window.addEventListener('hq.tasks.changed', refresh)
    return () => window.removeEventListener('hq.tasks.changed', refresh)
  }, [])
  const wasConnected = useRef(connected)
  useEffect(() => {
    if (connected && !wasConnected.current) invalidate(n => n + 1)
    wasConnected.current = connected
  }, [connected])
  useEffect(() => {
    if (!invalidation || busy || dirty || panel || selection || data.loading) return
    const timer = window.setTimeout(() => {
      invalidate(0)
      data.reload()
    }, 500)
    return () => window.clearTimeout(timer)
  }, [!!invalidation, busy, dirty, panel, selection, data.loading])
  const latest = useMemo(() => current && list?.tasks.find((t) => t.id === current.id), [list, current])
  const stale = !!current && !!list && current.rev !== latest?.rev

  useEffect(() => {
    if (dirty || linkDraft) {
      protect(listing ? 'list' : 'task')
      return () => protect()
    }
  }, [dirty, linkDraft, protect, listing])
  useEffect(() => {
    if (busy || dirty || panel || selection) return
    const refresh = () => data.reload()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [busy, dirty, panel, selection])
  useEffect(() => {
    if (!linked || !list || data.loading) return
    const item = list.tasks.find((t) => t.id === linked)
    const workspace = get().workspace
    if (workspace?.task === linked) set({ workspace: { ...workspace, task: undefined } })
    if (item) open(item)
    else toast(uiText("This task is no longer available."))
  }, [linked, list, data.loading])
  useEffect(() => {
    choose(undefined)
  }, [selectedBot, selectedTag, selectedPriority, query])
  function clearFilters() {
    filterBot('')
    filterTag('')
    filterPriority('')
    sortBy('default')
  }
  function launch(next: typeof panel) {
    guardWorkspace(() => {
      reset()
      if (next === 'list' && section && list) setEditingList({ section, rev: list.rev })
      setPanel(next)
    })
  }
  function back() {
    setPanel(undefined)
    setEditingList(undefined)
    fail('')
  }
  async function apply(change: TaskChange, message: string) {
    if (pending) return false
    setCompleted(undefined)
    wait(true)
    fail('')
    try {
      const next = await window.hq.call('taskChange', { profile, change, timezone })
      data.reloadWith(next)
      refreshTaskReminders()
      toast(next.warning || message)
      return true
    } catch (e) {
      const message = errorText(e)
      fail(message)
      if (message.includes('changed in HQ')) {
        choose(undefined)
        data.reload()
      }
      return false
    } finally {
      wait(false)
    }
  }

  async function documentChange(change:TaskDocumentInput) {
    if(pending || stale || dirty || current?.id!==change.id || current?.rev!==change.rev)return false
    wait(true)
    fail('')
    try {
      const {list}=await window.hq.call('taskDocument',change)
      if(!list)return false
      const updated=list.tasks.find(item=>item.id===change.id)
      data.reloadWith(list)
      edit(before=>before?.id===change.id&&before.rev===change.rev ? updated : before)
      refreshTaskReminders()
      toast(list.warning || (change.action==='detach'?uiText("Attachment removed"):uiText("Attachment added")))
      return true
    } catch(e){
      const message=errorText(e)
      fail(message)
      if(message.includes('changed in HQ'))data.reload()
      return false
    } finally {
      wait(false)
    }
  }

  function reset(task?: HQTask) {
    setLink('')
    setCompleted(undefined)
    edit(task)
    back()
    remove(false)
    choose(undefined)
    keepLiteral(false)
    nameList(undefined)
    expand(!!task)
    setFields({})
    tags((task?.tags || []).join(', '))
    fail('')
  }
  function open(task: HQTask) {
    guardWorkspace(() => {
      reset(task)
      focus()
    })
  }
  useEffect(() => {
    const close = (event: Event) => {
      if (current || listing || expanded || dirty || selection) {
        event.preventDefault()
        if (selection) choose(undefined)
        else guardWorkspace(cancel)
      }
    }
    window.addEventListener('hq-back', close)
    return () => window.removeEventListener('hq-back', close)
  })
  function cancel() {
    if (busy) return
    reset()
    focus(current?.id)
  }
  function scrollToTop() {
    root.current?.closest('.work-scroll')?.scrollTo(0, 0)
  }
  function switchView(next: TaskView, selectedDay = '') {
    guardWorkspace(() => {
      reset()
      search('')
      focusWaiting(false)
      select(next)
      scrollToTop()
      pickDay(selectedDay)
      clearFilters()
    })
  }

  // Patch only edited fields. A change to a title must leave a timed due
  // date, Bot notes, list membership and recurring schedule intact.
  const defaults: TaskFields = current
    ? {}
    : {
        ...(activeView === 'today'
          ? { due: dates.today }
          : activeView === 'upcoming'
            ? { due: day || dates.tomorrow }
            : {}),
        ...(activeView.startsWith('list:') ? { section: activeView.slice(5) } : {}),
      }
  const value = { ...defaults, ...current, ...fields }
  const change = (patch: TaskFields) =>
    setFields((old) => {
      const next = { ...old, ...patch }
      const original = current || defaults
      for (const key of Object.keys(next) as (keyof TaskFields)[]) {
        if (next[key] === original[key] || (!next[key] && !original[key])) delete next[key]
      }
      return next
    })

  function duplicate(task: HQTask) {
    const { notes, who, bot, section, due, priority, starts, repeat, goal, milestone, alert } = task
    reset()
    expand(true)
    tags((task.tags || []).join(', '))
    setFields({
      title: ('Copy of ' + task.title).slice(0, 200),
      notes,
      who,
      bot,
      section,
      due,
      priority,
      starts: starts || null,
      repeat: repeat || null,
      goal,
      milestone,
      alert,
      steps: task.steps?.map((step) => ({ ...step, id: crypto.randomUUID(), done: false })),
    })
    focus()
  }
  async function openTaskChat(task: HQTask, action: 'draft' | 'reply' | 'send' = 'draft') {
    const reply = action === 'reply'
    const watcher = taskWatcher(task, lists)
    const target=taskChatTarget(task,id=>roster.has(id),lists)
    const sending = action === 'send'
    const unsent = 'No request sent. Open the task to review its chat.'
    if (sending && (!canChat || !target || task.who !== 'together' || task.status !== 'open' ||
        task.queued || task.chat || window.hq.utility || !roster.has(target))) return toast(unsent)
    if (!target || task.status==='done' || !canChat) return
    const panel = root.current
    const opening = get().key
    wait(true)
    fail('')
    try {
      if (!mac && !remote && watcher) {
        // Gateways without linked task chats can still open a reviewed draft.
        const fresh = await window.hq.call('tasks', { profile })
        if (!panel?.isConnected || get().key !== opening) return
        const latest = fresh.tasks.find(t => t.id === task.id)
        if (fresh.enabled === false || !latest || latest.rev !== task.rev || latest.chat ||
            taskWatcher(latest, fresh.sections) !== watcher)
          throw Error('This task or its Bot changed. Refresh Tasks and review it again.')
        startDraft(target, taskRequest(latest, reply, true))
        return
      }
      const linked=await window.hq.call('taskChat',{profile,id:task.id,rev:task.rev,bot:target,watcher})
      refreshTaskReminders()
      if (!panel?.isConnected || get().key !== opening) {
        if (sending) toast(unsent)
        return
      }
      const chat=linked.chat
      if (!chat || chat.profile!==target) throw Error('Refresh Tasks and check the assigned Bot.')
      data.reload()
      edit(value=>value?.id===task.id && value.rev===task.rev ? linked : value)
      const note=taskRequest(linked,reply,!!watcher)
      if (sending && (linked.who !== 'together' || linked.bot !== target || linked.status !== 'open' ||
          linked.id !== task.id || note !== taskRequest(task))) return toast(unsent)
      if (window.hq.utility) {
        await window.hq.windowAction({action:'focusOwner',intent:{type:'chat',profile:chat.profile,sid:chat.session_id,note}})
        return
      }
      await selectBot(chat.profile,chat.session_id)
      const {key,threads,host}=get()
      const thread=threads[key]
      if (!thread || thread.profile!==chat.profile || thread.sid!==chat.session_id || thread.loading ||
          thread.error || thread.readonly || thread.archived || host?.readOnly) {
        if (sending) toast(unsent)
        return
      }
      if (thread.draft || thread.quoted || thread.files.length || thread.links?.length || thread.submitting)
        return toast(sending ? 'No request sent. Review your existing draft first.' : 'Your draft is still here. Review it before replying.')
      if (sending && (thread.running || thread.rows.length || thread.branch || thread.held ||
          thread.prompts.length || thread.queued.length)) return toast(unsent)
      setDraft(note,key)
      if (sending) await sendTyped(key)
    } catch (e) {
      if (sending) toast('Task saved. Couldn’t send the help request. ' + errorText(e))
      else if (panel?.isConnected) {
        fail(errorText(e))
        data.reload()
      }
    } finally {
      wait(false)
    }
  }

  async function save(task?: HQTask, toggle = false, after?: 'draft' | 'send') {
    if (pending) return
    setCompleted(undefined)
    wait(true)
    fail('')
    try {
      if (listing && !toggle) {
        const created = await window.hq.call('taskListCreate', {
          profile,
          rev: list!.rev,
          name: listName.trim(),
        })
        reset()
        select(`list:${created.id}`)
        search('')
        data.reloadWith({ ...list!, sections: [...lists, created] })
        focus()
        toast(uiText("List created"))
        return
      }
      const patch: TaskFields = toggle
        ? { status: task?.status === 'done' ? 'open' : 'done' }
        : { ...defaults, ...fields }
      if (!toggle && tagText !== (task?.tags || []).join(', ')) {
        patch.tags = [
          ...new Set(
            tagText
              .split(',')
              .map((s) => s.trim().replace(/^#/, ''))
              .filter(Boolean),
          ),
        ]
      }
      const saved = task
        ? await window.hq.call('taskUpdate', { profile, timezone, id: task.id, rev: task.rev, fields: patch,
            ...(after === 'send' ? {exactRevision: true} : {}) })
        : await window.hq.call('taskCreate', { profile, timezone, fields: patch })
      refreshTaskReminders()
      if (!toggle) {
        reset()
        if (!task) {
          focusWaiting(false)
          search('')
          clearFilters()
          pickDay('')
          if (!taskGroups({ ...list!, tasks: [saved] }, activeView, '', dates, name).length) {
            select(saved.who === 'bot' ? 'bots' : 'all')
          }
        }
        focus(task?.id)
      }
      if (saved.queued) toast(after === 'send'
        ? 'Task saved on this device. No request sent. Reopen it after syncing to ask for help.'
        : 'Saved on this device. Tasks will sync when connected.')
      else if (toggle && saved.status === 'done') {
        // A repeated occurrence that has already rolled forward is a new task state.
        // Never use it or a refreshed revision to undo the preceding completion.
        set({ notice: undefined })
        setCompleted(saved)
      } else {
        toast(
          toggle
            ? task?.status === 'done'
              ? uiText("Task reopened")
              : uiText("Next occurrence scheduled")
            : task
              ? uiText("Task saved")
              : uiText("Task added"),
        )
      }
      // A row can be opened again before HQ finishes refreshing the list.
      // Use the returned revision immediately, including for step-only edits.
      const tasks = task
        ? list!.tasks.map((item) => (item.id === saved.id ? saved : item))
        : [...list!.tasks, saved]
      data.reloadWith({ ...list!, tasks })
      if (after && !toggle && !saved.queued) {
        if (after === 'send' && (saved.bot !== helper?.id || (task && saved.id !== task.id)))
          return toast('Task saved. No request sent. Check the assigned Bot.')
        await openTaskChat(saved,after)
      }
    } catch (e) {
      const message = errorText(e)
      fail(message)
      if (message.includes('changed in HQ')) data.reload()
    } finally {
      wait(false)
    }
  }

  async function schedule(task: HQTask, day: string) {
    if (pending) return
    wait(true)
    fail('')
    try {
      const due = dates.stamp(day, dates.time(task.due))
      const saved = await window.hq.call('taskUpdate', {
        profile, timezone, id: task.id, rev: task.rev, fields: { due },
      })
      setCompleted(undefined)
      data.reloadWith({ ...list!, tasks: list!.tasks.map(t => t.id === saved.id ? saved : t) })
      refreshTaskReminders()
      toast(saved.queued ? 'Saved on this device. Tasks will sync when connected.' : 'Scheduled for ' + dates.label(due))
      focus(task.id)
    } catch (e) {
      const message = errorText(e)
      fail(message)
      if (message.includes('changed in HQ')) data.reload()
    } finally {
      wait(false)
    }
  }

  const order = useTaskOrder({
    enabled: sort === 'position' && !selection && !pending && !logbook,
    apply,
    focus,
    fail,
  })

  function refresh() {
    fail('')
    data.reload()
  }
  useEffect(() => {
    const page = titleSlot?.closest('main')
    if (!page || pending || panel || current) return
    page.addEventListener('hq:page-refresh', refresh)
    return () => page.removeEventListener('hq:page-refresh', refresh)
  })

  const favoriteFilter = view === 'mine' || view === 'open'
  const heading = searching
    ? 'Search results'
    : view === 'mine'
      ? 'Assigned to me'
      : view === 'open'
        ? 'Open tasks'
        : section?.name || viewTitle(view) || 'Tasks'
  const showSidebar = wide && sidebar && !!list
  const navigation = useMemo(
    () =>
      list &&
      !panel && (
        <TaskNavigation
          list={list}
          heading={showSidebar ? undefined : heading}
          active={searching ? undefined : favoriteFilter ? 'all' : view}
          busy={busy}
          pending={pending}
          switchView={switchView}
          launch={launch}
          newList={
            listing
              ? undefined
              : () =>
                  guardWorkspace(() => {
                    reset()
                    nameList('')
                    focus()
                  })
          }
        />
      ),
    [
      list,
      panel,
      showSidebar,
      heading,
      searching,
      favoriteFilter,
      view,
      busy,
      pending,
      listing,
      section,
    ],
  )
  const week = useMemo(
    () =>
      !current &&
      !panel &&
      upcoming && (
        <TaskWeek
          dates={dates}
          chosen={day}
          select={(d) =>
            guardWorkspace(() => {
              reset()
              pickDay(d)
            })
          }
          tasks={filtered}
        />
      ),
    [current, panel, upcoming, dates, day, filtered],
  )
  // Row callbacks use the displayed task revision. Only the non-toggle
  // submit path reads the editor fields, so typing needn't rebuild this tree.
  const sections = useMemo(
    () =>
      current || panel || list?.enabled === false
        ? null
        : groups.map((group, i) => (
            <Section
              key={i}
              className="task-group"
              title={
                i === 0 && group.label === heading ? undefined : (
                  <>
                    <span className={group.label === 'Overdue' ? 'danger' : ''}>{group.label}</span>{' '}
                    <small>{group.rows.length}</small>
                  </>
                )
              }
              action={
                group.more && group.more > 0 && group.view ? (
                  <button onClick={() => switchView(group.view!)}>
                    {group.more} {uiText("more")} <ChevronRight size={14} />
                  </button>
                ) : null
              }
            >
              {group.rows.map((t, index) => {
                const done = t.status === 'done'
                const assigned = t.who !== 'me'
                const face = assigned ? roster.get(t.bot || 'default') : undefined
                const waiting = t.status === 'needs_you' || t.status === 'ready'
                const watching = taskWatcher(t, lists)
                const responder = waiting && (!readOnly || t.chat) && roster.get(t.chat?.profile || watching || t.bot || '')
                const listName = t.section && listNames.get(t.section)
                const description = [
                  assigned && (t.who === 'together' ? 'With ' : '') + name(t.bot || 'default'),
                  listName && (searching || (!section && !group.view)) && listName,
                  !!t.steps?.length && t.steps.filter((s) => s.done).length + '/' + t.steps.length + ' steps',
                  t.repeat && repeatLabel(t.repeat),
                  ...(t.tags?.map((tag) => '#' + tag) || []),
                ]
                  .filter(Boolean)
                  .join(' · ')
                const due = dates.day(t.due)
                const dueText =
                  (today && due === dates.today) || (upcoming && due === taskDay(t, dates))
                    ? dates.timeLabel(t.due)
                    : dates.label(t.due)
                return (
                  <div
                    key={t.id}
                    {...order.row(group.rows, index)}
                    className={
                      'task-row' + (done ? ' completed' : '') + (t.id === completed?.id ? ' just-done' : '')
                    }
                  >
                    {selection ? (
                      <input
                        type="checkbox"
                        aria-label={'Select ' + t.title}
                        checked={selection.some((s) => s.id === t.id)}
                        onChange={(e) =>
                          choose(
                            e.target.checked ? [...selection, t] : selection.filter((s) => s.id !== t.id),
                          )
                        }
                      />
                    ) : (
                      <Button
                        icon={done ? CircleCheck : Circle}
                        size={20}
                        plain
                        disabled={pending}
                        label={(done ? 'Reopen ' : 'Complete ') + t.title}
                        onClick={() => void save(t, true)}
                      />
                    )}
                    <button
                      type="button"
                      data-task={t.id}
                      disabled={busy}
                      onClick={() =>
                        selection
                          ? choose(
                              selection.some((s) => s.id === t.id)
                                ? selection.filter((s) => s.id !== t.id)
                                : [...selection, t],
                            )
                          : open(t)
                      }
                    >
                      <TaskRowCopy task={t} description={description} face={face} />
                      {due && (
                        <small className={done || selection ? 'task-due' : 'sr-only'}>
                          {dates.label(t.due)}
                        </small>
                      )}
                    </button>
                    {responder && !selection && (
                      <button
                        className="task-reply"
                        aria-label={'Reply to ' + responder.name + ' about ' + t.title}
                        title={t.chat ? uiText("Continue task chat") : uiText("Open a reply draft for review")}
                        disabled={pending}
                        onClick={() => {
                          if (t.chat) void selectBot(t.chat.profile, t.chat.session_id)
                          else if (canChat && (watching || (t.bot && t.who !== 'me')))
                            guardWorkspace(() => void openTaskChat(t, 'reply'))
                          else
                            startDraft(
                              responder.id,
                              ['About “' + t.title + '” (task ' + t.id + ')', t.status_note, 'My reply']
                                .filter(Boolean)
                                .join('\n\n') + '\n',
                            )
                        }}
                      >
                        <Reply size={15} /> {uiText("Reply")}
                      </button>
                    )}
                    {!done && !selection && (
                      <TaskScheduleMenu
                        task={t}
                        dates={dates}
                        dueText={dueText}
                        disabled={pending}
                        schedule={(day) => void schedule(t, day)}
                      />
                    )}
                    {sort === 'position' && !selection && !pending && !done && !logbook && (
                      <Reorder
                        label={t.title}
                        index={index}
                        count={group.rows.length}
                        onMove={(delta) => order.move(group.rows, index, index + delta)}
                      />
                    )}
                  </div>
                )
              })}
            </Section>
          )),
    [
      current,
      panel,
      list,
      groups,
      heading,
      roster,
      section,
      searching,
      dates,
      today,
      upcoming,
      selection,
      completed,
      pending,
      busy,
      canChat,
      profile,
      sort,
      logbook,
      name,
      listNames,
    ],
  )

  if (!list && !dirty) return <Feedback {...data} />
  if (list && panel) {
    const props = { list, busy: pending, back, apply, protect, bots: [...roster.values()] }
    return (
      <div
        className="tasks-workspace"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) {
            e.preventDefault()
            guardWorkspace(back)
          }
        }}
      >
        <div className="task-inline">
          <button type="button" className="secondary" disabled={busy} onClick={() => guardWorkspace(back)}>
            <ChevronLeft size={16} />
            {uiText("Tasks")}
          </button>
          <h3>
            {{ reminders: 'Reminders', settings: 'Preferences', goals: 'Goals', suggestions: 'Suggestions', list: 'Lists' }[panel]}
          </h3>
          {panel === 'goals' && (
            <button className="secondary" onClick={() => launch('suggestions')}>
              {uiText("Review proposals")}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="feedback">
            {error}
          </p>
        )}
        {panel === 'settings' && list.settings && (
          <TaskSettings
            {...props}
            reminders={mac && list.enabled !== false ? () => launch('reminders') : undefined}
          />
        )}
        {panel === 'reminders' && mac && (
          <ReminderImport
            key={profile}
            profile={profile}
            busy={busy}
            wait={wait}
            reload={() => {
              data.reload()
              refreshTaskReminders()
            }}
          />
        )}
        {panel === 'goals' && <TaskGoals {...props} open={open} />}
        {panel === 'suggestions' && <Suggestions {...props} />}
        {panel === 'list' && editingList && <TaskLists {...props} {...editingList} />}
      </div>
    )
  }
  if (list?.enabled === false)
    return (
      <div className="tasks-empty" role="status">
        <h3>{uiText("Tasks is turned off in HQ")}</h3>
        <p>{uiText("Your lists and goals are kept. Turn Tasks back on to continue.")}</p>
        {list.settings && (
          <button className="primary" onClick={() => launch('settings')}>
            {uiText("Task settings")}
          </button>
        )}
        <button className="secondary" onClick={data.reload}>
          {uiText("Refresh tasks")}
        </button>
      </div>
    )
  const owner = value.who || 'me'
  const personal = owner === 'me' && current?.who === 'me' ? current : undefined
  const watcher = personal && taskWatcher(personal, lists)
  const recipient = personal && canChat
    ? taskChatTarget(personal, id => roster.has(id), lists)
    : profile
  const helper = roster.get(owner === 'me' ? recipient || '' : value.bot || 'default')
  const offerHelp = canChat && helper && owner === 'together' && !window.hq.utility &&
    !current?.queued && (!current || (value.status === 'open' && (!current.chat || current.bot !== helper.id)))
  if (list && !current && !dirty && view.startsWith('list:') && !section)
    return <div className="tasks-empty" role="status">
      <h3>{uiText("This task list is unavailable.")}</h3>
      <button className="secondary" onClick={data.reload}>{uiText("Refresh tasks")}</button>
      <button className="secondary" onClick={() => switchView('all')}>{uiText("Show all tasks")}</button>
    </div>
  const filters = [
    selectedBot && name(selectedBot),
    selectedPriority && priority[Number(selectedPriority)] + ' priority',
    selectedTag && '#' + selectedTag,
  ].filter(Boolean)
  const hasFilters = filters.length > 0 || sort !== 'default'
  const caughtUp = today && !!list?.tasks.length && !filters.length && summary.done === summary.total
  function beginSelection(items: HQTask[]) {
    guardWorkspace(() => {
      reset()
      scrollToTop()
      choose(items)
    })
  }
  const actions: Action[] = []
  if (!listing && !expanded) {
    if (!selection && !updating && groups.length) {
      actions.push({ label: uiText("Select tasks"), icon: ListChecks, action: () => beginSelection([]) })
      if (groups[0].label === 'Overdue')
        actions.push({ label: uiText("Select overdue"), icon: ListChecks, action: () => beginSelection(groups[0].rows.slice(0, 200)) })
    }
    if (section) actions.push({ label: uiText("Edit list"), icon: SlidersHorizontal, action: () => launch('list') })
  }
  const utilities: Action[] = []
  if (list?.settings)
    utilities.push({ label: uiText("Task settings"), icon: Settings2, disabled: pending, action: () => launch('settings') })
  utilities.push({ label: uiText("Refresh tasks"), icon: RefreshCw, disabled: pending, action: refresh })
  const windowActions: Action[] = []
  if (showSearch) windowActions.push({ label: uiText("Search HQ"), icon: Search, action: () => modal('search') })
  if (detach) windowActions.push(detach)
  const placeholder = section
    ? 'Add to ' + section.name
    : defaults.due
      ? 'Add a task for ' + dates.label(defaults.due).toLowerCase()
      : 'Add a task'
  return (
    <div
      className={'tasks-workspace' + (showSidebar ? ' with-list' : '')}
      ref={root}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        if (selection || confirmDelete) {
          e.preventDefault()
          choose(undefined)
          remove(false)
        } else if (expanded || listing || dirty) {
          e.preventDefault()
          guardWorkspace(cancel)
        } else if (query) {
          e.preventDefault()
          search('')
        }
      }}
    >
      {completed &&
        list?.tasks.some((t) => t.id === completed.id && t.rev === completed.rev && t.status === 'done') &&
        createPortal(
          <div className="toast task-undo" role="status">
            <CircleCheck size={17} /> {uiText("Task completed")}
            <button disabled={pending} onClick={() => void save(completed, true)}>
              {uiText("Undo")}
            </button>
          </div>,
          document.body,
        )}
      {titleSlot &&
        navigation &&
        createPortal(
          <>
            {showSidebar ? <span className="ellipsis">{heading}</span> : navigation}
            {!listing && !expanded && summary.total > 0 && (
              <span className={remote ? 'task-overview remote-overview' : 'task-overview'}>
                <span className="task-progress">
                  {today && (
                    <svg width="17" height="17" viewBox="0 0 20 20" fill="none" strokeWidth="2.5"
                      role="progressbar" aria-label={uiText("Today’s progress")} aria-valuenow={summary.done}
                      aria-valuetext={remote ? `${summary.done} of ${summary.total} done` : undefined}
                      aria-valuemin={0} aria-valuemax={summary.total}>
                      <circle cx="10" cy="10" r="8" stroke="var(--line)" />
                      <circle cx="10" cy="10" r="8" stroke="var(--positive)" pathLength="1"
                        strokeDasharray={summary.done / summary.total + ' 1'} transform="rotate(-90 10 10)" />
                    </svg>
                  )}
                  {logbook
                    ? summary.done + ' done'
                    : today
                      ? remote ? <>
                          <span className="today-full">{summary.done} of {summary.total} done</span>
                          <span className="today-short" aria-hidden="true">{summary.done}/{summary.total}</span>
                        </> : summary.done + ' of ' + summary.total + ' done'
                      : summary.total - summary.done + ' open · ' + summary.done + ' done'}
                </span>
                {canFocus && !selection && (
                  <button
                    className="task-waiting"
                    aria-pressed={waitingOnly}
                    aria-label={waitingOnly ? uiText("Show all of Today") : summary.waiting.length + ' waiting on you'}
                    onClick={() => {
                      scrollToTop()
                      focusWaiting(!waitingOnly)
                    }}
                  >
                    {waitingOnly ? <X size={15} /> : <MessageCircle size={15} />}
                    {waitingOnly ? uiText("Show all") : summary.waiting.length + ' waiting'}
                  </button>
                )}
              </span>
            )}
            <span className="tasks-toolbar">
              {wide && (
                <Button
                  plain
                  icon={PanelLeft}
                  label={sidebar ? uiText("Hide Tasks sidebar") : uiText("Show Tasks sidebar")}
                  aria-pressed={sidebar}
                  onClick={() => set({ taskSidebar: !sidebar })}
                />
              )}
              <label className={'search-field' + (query ? ' has-query' : '')} title={uiText("Search all tasks")}>
                <Search size={18} />
                <input
                  type="search"
                  aria-label={uiText("Search all tasks")}
                  placeholder={uiText("Search all tasks")}
                  value={query}
                  onChange={(e) => {
                    scrollToTop()
                    search(e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
                    e.preventDefault()
                    search('')
                    titleSlot.closest('header')?.querySelector('h2')?.focus()
                  }}
                />
                {query && <Button label={uiText("Clear search")} icon={X} plain size={15} onClick={() => search('')} />}
              </label>
              <Button
                plain
                icon={ListFilter}
                label={uiText("Sort and filter tasks")}
                aria-pressed={tools || hasFilters}
                aria-expanded={tools}
                onClick={() => {
                  if (!tools) scrollToTop()
                  showTools(!tools)
                }}
              />
              <Button
                plain
                icon={Ellipsis}
                label={uiText("Task actions")}
                aria-haspopup="menu"
                aria-expanded={!!menu}
                onClick={(event) => showMenu(menu ? undefined : anchor(event, false, true))}
              />
              {menu && <Menu at={menu} items={menuGroups(actions, utilities, windowActions)} close={() => showMenu(undefined)} />}
            </span>
          </>,
          titleSlot,
        )}
      {showSidebar && navigation}
      <div className="task-content" aria-busy={updating} inert={updating}>
        {!current && (
          <>
            {selection && (
              <button className="secondary" onClick={() => choose(groups.flatMap((g) => g.rows).slice(0, 200))}>
                {groups.reduce((n, group) => n + group.rows.length, 0) > 200
                  ? uiText("Select first 200")
                  : uiText("Select all shown")}
              </button>
            )}
            {!tools && hasFilters && (
              <div className="task-inline task-filters">
                <span>
                  {[...filters, sort !== 'default' && sortOptions.find(([id]) => id === sort)?.[1]]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <button onClick={clearFilters}>{uiText("Reset")}</button>
              </div>
            )}
          </>
        )}
        {!current && tools && (
          <div className="task-inline task-filters">
            <Select label={uiText("Sort tasks")} value={sort} change={sortBy} options={sortOptions} />
            <Select
              label={uiText("Filter by Bot")}
              value={selectedBot}
              change={filterBot}
              options={[
                ['', uiText("All Bots")],
                ...[...roster.values()].map((b): [string, string] => [b.id, b.name]),
              ]}
            />
            <Select
              label={uiText("Filter by priority")}
              value={selectedPriority}
              change={filterPriority}
              options={[['', uiText("All priorities")], ...priority.map((s, i): [string, string] => [String(i), s])]}
            />
            <Select
              label={uiText("Filter by tag")}
              value={selectedTag}
              change={filterTag}
              options={[
                ['', uiText("All tags")],
                ...tagOptions,
              ]}
            />
            <button className="secondary" onClick={clearFilters}>
              {uiText("Reset")}
            </button>
          </div>
        )}
        {selection && list && (
          <TaskSelection
            items={selection}
            list={list}
            dates={dates}
            busy={pending}
            apply={apply}
            close={() => choose(undefined)}
          />
        )}
        {week}
        {current && (
          <div className="task-inline">
            <button type="button" className="secondary" disabled={busy} title={uiText("Back")} onClick={() => guardWorkspace(cancel)}>
              <ChevronLeft size={16} />
              {uiText(heading)}
            </button>
            <h3>{uiText("Task details")}</h3>
          </div>
        )}
        {current?.suggestedTitle && !dirty && !stale && (
          <button className="secondary" disabled={pending || list?.offline || current.queued}
            onClick={async () => {
              wait(true)
              fail('')
              try {
                const saved = await window.hq.call('taskUpdate', { profile, id: current.id, rev: current.rev,
                  fields: { title: current.suggestedTitle }, exactRevision: true })
                reset(saved)
                if (saved.title !== current.suggestedTitle) fail('HQ returned a different title. Review the saved task.')
              } catch (e) { fail(errorText(e)) }
              finally { wait(false); data.reload() }
            }}>Use suggested title · {current.suggestedTitle}</button>
        )}
        {!selection && (
          <form
            className={'task-form' + (expanded ? ' expanded' : '')}
            onSubmit={(e) => {
              e.preventDefault()
              const review = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='review'
              if (listing ? listName.trim() : dirty && value.title?.trim() && !stale)
                void save(current, false, review ? 'draft' : undefined)
            }}
          >
            {listing ? (
              <div className="task-quick">
                <input
                  ref={title}
                  aria-label={uiText("List name")}
                  className="field"
                  maxLength={60}
                  placeholder={uiText("List name")}
                  disabled={busy}
                  value={listName}
                  onChange={(e) => nameList(e.target.value)}
                />
                <button type="button" className="secondary" disabled={busy} onClick={cancel}>
                  {uiText("Cancel")}
                </button>
                <button className="primary" disabled={pending || !listName.trim()}>
                  {uiText("Create list")}
                </button>
              </div>
            ) : (
              <div className="task-quick">
                <input
                  ref={title}
                  aria-label={uiText("Task title")}
                  className="field"
                  maxLength={200}
                  placeholder={placeholder}
                  disabled={busy}
                  value={value.title || ''}
                  onChange={(e) => {
                    keepLiteral(false)
                    change({ title: e.target.value })
                  }}
                />
                {!expanded && (
                  <>
                    <Button
                      icon={SlidersHorizontal}
                      plain
                      label={uiText("Task options")}
                      disabled={busy}
                      onClick={() => expand(true)}
                    />
                    <button className="primary" disabled={!value.title?.trim() || pending}>
                      <Plus size={16} />
                      {uiText("Add task")}
                    </button>
                  </>
                )}
              </div>
            )}
            {proposed && (
              <div className="task-inline task-preview">
                <span>
                  {proposed.fields.title} · {proposed.summary}
                </span>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const { tags: parsed, ...patch } = proposed.fields
                    change(patch)
                    tags((parsed || []).join(', '))
                    expand(true)
                  }}
                >
                  {uiText("Use details")}
                </button>
                <button type="button" onClick={() => keepLiteral(true)}>
                  {uiText("Keep as typed")}
                </button>
              </div>
            )}
            {expanded && (
              <>
                <fieldset disabled={busy} className="task-fields">
                  {list && <TaskDates value={value} dates={dates} list={list} change={change} />}
                  {!!lists.length && (
                    <label>
                      {uiText("List")}
                      <select
                        className="field"
                        value={value.section || ''}
                        onChange={(e) => change({ section: e.target.value || null })}
                      >
                        <option value="">{uiText("No list")}</option>
                        {lists.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    {uiText("Assigned to")}
                    <select
                      className="field"
                      value={owner}
                      onChange={(e) =>
                        change({
                          who: e.target.value as TaskFields['who'],
                          bot: e.target.value === 'me' ? null : value.bot || bot.id,
                          ...(e.target.value === 'me' && value.steps?.some(step=>step.who==='bot')
                            ? {steps:value.steps.map(step=>({...step,who:'me' as const}))} : {}),
                        })
                      }
                    >
                      <option value="me">{uiText("Me")}</option>
                      <option value="together">{uiText("Together")}</option>
                      <option value="bot" disabled={!!value.repeat}>
                        {uiText("Bot")}
                      </option>
                    </select>
                  </label>
                  {owner !== 'me' && (
                    <label>
                      {uiText("Bot")}
                      <select
                        className="field"
                        value={value.bot || 'default'}
                        onChange={(e) => change({ bot: e.target.value })}
                      >
                        {!helper && (
                          <option value={value.bot || 'default'} disabled>
                            {value.bot || 'default'} {uiText("(Unavailable)")}
                          </option>
                        )}
                        {[...roster.values()].map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} · @{b.id}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {list?.fields && (
                    <>
                      <label>
                        {uiText("Priority")}
                        <select
                          className="field"
                          value={value.priority || 0}
                          onChange={(e) => change({ priority: Number(e.target.value) })}
                        >
                          {priority.map((p, i) => (
                            <option key={p} value={i}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {uiText("Tags")}
                        <input
                          className="field"
                          value={tagText}
                          placeholder={uiText("Separate with commas")}
                          onChange={(e) => tags(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  <label className="task-notes">
                    {uiText("Notes")}
                    <textarea
                      className="field"
                      maxLength={4000}
                      value={value.notes || ''}
                      onChange={(e) => change({ notes: e.target.value })}
                    />
                  </label>
                </fieldset>
                {(owner === 'together' || !!value.steps?.length) && (
                  <Section
                    title={uiText("Steps")}
                    action={
                      owner === 'together' && (
                        <button
                          type="button"
                          disabled={busy || (value.steps?.length || 0) >= 50}
                          onClick={() =>
                            change({
                              steps: [
                                ...(value.steps || []),
                                { id: crypto.randomUUID(), title: '', who: 'me', done: false },
                              ],
                            })
                          }
                        >
                          <Plus size={15} /> {uiText("Add step")}
                        </button>
                      )
                    }
                  >
                    {value.steps?.map((step, i) => {
                      const stepName = step.who === 'bot' ? helper?.name || 'Bot' : 'Me'
                      const modify = (patch: Partial<typeof step>) =>
                        change({ steps: value.steps?.map((s) => (step === s ? { ...s, ...patch } : s)) })
                      return (
                        <div className="row task-step" key={step.id}>
                          <input
                            aria-label={step.title + ' · ' + stepName}
                            type="checkbox"
                            checked={step.done}
                            disabled={busy}
                            onChange={() => modify({ done: !step.done })}
                          />
                          <input
                            className="field"
                            required
                            autoFocus={!step.title}
                            aria-label={uiText("Step title")}
                            placeholder={uiText("Step title")}
                            maxLength={120}
                            disabled={busy}
                            value={step.title}
                            onChange={(e) => modify({ title: e.target.value })}
                          />
                          <select
                            aria-label={uiText("Step owner")}
                            className="field"
                            disabled={busy}
                            value={step.who}
                            onChange={(e) => modify({ who: e.target.value === 'bot' ? 'bot' : 'me' })}
                          >
                            <option value="me">{uiText("Me")}</option>
                            <option value="bot" disabled={owner==='me'}>{helper?.name || uiText("Bot")}</option>
                          </select>
                          <Reorder
                            index={i}
                            count={value.steps!.length}
                            label={'step ' + (i + 1)}
                            onMove={(d) => change({ steps: move(value.steps!, i, d) })}
                          />
                          {current && !step.done && (
                            <button
                              type="button"
                              disabled={dirty || pending}
                              onClick={async () => {
                                if (
                                  await apply(
                                    {
                                      kind: 'promote',
                                      task: { id: current.id, rev: current.rev },
                                      step: step.id,
                                    },
                                    'Step moved to a new task',
                                  )
                                )
                                  cancel()
                              }}
                            >
                              {uiText("Promote")}
                            </button>
                          )}
                          <Button
                            icon={X}
                            label={'Remove step ' + (i + 1)}
                            plain
                            disabled={busy}
                            onClick={() => change({ steps: value.steps?.filter((s) => s !== step) })}
                          />
                        </div>
                      )
                    })}
                  </Section>
                )}
                {current && (current.status_note || current.page?.summary || current.page?.next) && (
                  <Section title={status[current.status]}>
                    {current.status_note && <Row>{current.status_note}</Row>}
                    {current.page?.summary && <Row>{current.page.summary}</Row>}
                    {current.page?.next && <Row detail={current.page.next}>{uiText("Next")}</Row>}
                  </Section>
                )}
                {current && <TaskResults key={current.id} task={current} profile={profile} disabled={dirty || pending || stale}
                  files={!!list?.files} document={documentChange} linkDraft={linkDraft} setLink={setLink} />}
                {current && (
                  <div className="task-inline task-options">
                    {owner !== 'me' && !!current.bot && current.status !== 'done' && (
                      <button
                        type="button"
                        disabled={dirty || pending}
                        onClick={async () => {
                          if (
                            await apply(
                              {
                                kind: 'prepare',
                                task: { id: current.id, rev: current.rev },
                                enabled: !current.prep,
                              },
                              'Preparation updated',
                            )
                          )
                            cancel()
                        }}
                      >
                        {owner==='bot'
                          ? current.prep ? 'Stop extra preparation' : 'Allow extra preparation'
                          : current.prep ? uiText("Stop Bot preparation") : uiText("Allow Bot preparation")}
                      </button>
                    )}
                    <button type="button" disabled={dirty || pending} onClick={() => duplicate(current)}>
                      {uiText("Duplicate task")}
                    </button>
                    {!confirmDelete ? (
                      <button
                        type="button"
                        className="danger"
                        disabled={dirty || pending}
                        onClick={() => remove(true)}
                      >
                        {uiText("Delete task")}
                      </button>
                    ) : (
                      <>
                        <span>{uiText("Permanently delete this task and its attached files?")}</span>
                        <button type="button" onClick={() => remove(false)}>
                          {uiText("Keep task")}
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={dirty || pending}
                          onClick={async () => {
                            if (
                              await apply(
                                { kind: 'delete', items: [{ id: current.id, rev: current.rev }] },
                                'Task removed',
                              )
                            )
                              cancel()
                          }}
                        >
                          {uiText("Confirm deletion")}
                        </button>
                      </>
                    )}
                  </div>
                )}
                {canChat && helper && owner==='bot' && value.status!=='done' && (
                  <p className="task-owner-note">
                    {helper.name} can work on assigned tasks in the background and use model credits.
                  </p>
                )}
                {watcher && !dirty && (
                  <p className="task-owner-note">
                    {roster.has(watcher) ? 'Watched by ' + name(watcher) : 'The Bot watching this list is unavailable.'}
                  </p>
                )}
                {offerHelp && helper && (
                  <p className="task-owner-note">
                    {dirty && 'Saving alone won’t send a message. '}
                    {connected
                      ? `Send the task details to ${helper.name} so they can ask which parts to take on.`
                      : `Reconnect to send a help request to ${helper.name}.`}
                  </p>
                )}
                <div className="task-actions">
                  {current && helper && !readOnly && !(canChat && current.chat) && !(offerHelp && dirty) && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={pending || dirty || stale || !!linkDraft}
                      title={uiText("Open a new draft for review")}
                      onClick={() => canChat && current.status!=='done'
                        ? void openTaskChat(current)
                        : startDraft(
                          helper.id,
                          'Can you help me with this task?\n\n' +
                            current.title +
                            '\n(Task id ' +
                            current.id +
                            ')',
                        )
                      }
                    >
                      <MessageCircle size={16} />
                      <span className="ellipsis">{offerHelp ? 'Review draft' : 'Ask ' + helper.name}</span>
                    </button>
                  )}
                  <button type="button" className="secondary" disabled={busy} onClick={cancel}>
                    {uiText("Cancel")}
                  </button>
                  {(!offerHelp || dirty) && (
                    <button className={offerHelp ? 'secondary' : 'primary'} disabled={pending || !dirty || !value.title?.trim() || stale}>
                      {busy && <Spinner />}
                      {current ? uiText("Save task") : uiText("Add task")}
                    </button>
                  )}
                  {canChat && !current && helper && owner!=='me' && (
                    <button className="secondary" type="submit" value="review"
                      disabled={pending || !dirty || !value.title?.trim()}
                      title={'Review the first message in a new task chat with '+helper.name}>
                      Add and open chat
                    </button>
                  )}
                  {offerHelp && (
                    <button type="button" className="primary"
                      disabled={pending || stale || !value.title?.trim() || !!linkDraft || !connected}
                      onClick={() => current && !dirty ? void openTaskChat(current,'send') : void save(current,false,'send')}>
                      {!current ? 'Add and send' : dirty ? 'Save and send' : 'Send help request'}
                    </button>
                  )}
                </div>
              </>
            )}
          </form>
        )}
        {stale ? (
          <div role="alert" className="feedback">
            {latest
              ? uiText("This task changed in HQ. Reload it to review the latest version.")
              : uiText("This task was removed in HQ.")}
            {latest && <button onClick={() => open(latest)}>{uiText("Reload task")}</button>}
          </div>
        ) : (
          error && (
            <div role="alert" className="feedback">
              {error}
            </div>
          )
        )}
        {list?.offline && <div className="feedback" role="status">{uiText("Offline · Showing tasks saved on this device.")}</div>}
        {list?.pendingEdits?.map(item => <details key={item.key}>
          <summary>{item.blocked ? 'Review unsynced changes' : 'Waiting to sync'} · {item.title}</summary>
          {item.blocked && <p role="alert">{uiText("Check the current task before applying these changes manually. HQ couldn’t confirm the save.")}</p>}
          {Object.entries(item.fields).map(([key,value])=><p key={key}>{key} · {typeof value === 'string' ? value : JSON.stringify(value)}</p>)}
          <button className="secondary" disabled={pending} onClick={async()=>{
            wait(true)
            try { await window.hq.call('discardTaskEdit',{key:item.key}); data.reload() }
            catch (e) { fail(errorText(e)) } finally { wait(false) }
          }}>{uiText("Discard local changes")}</button>
        </details>)}
        {data.error && <Feedback {...data} />}
        {!current && caughtUp && !selection && !expanded && !listing && (
          <div className="tasks-empty task-caught-up" role="status">
            <CircleCheck size={28} />
            <h3>{uiText("You’re all caught up")}</h3>
            <button onClick={() => switchView('upcoming', dates.tomorrow)}>
              {uiText("View tomorrow")} <ChevronRight size={15} />
            </button>
          </div>
        )}
        {!current &&
          (groups.length
            ? sections
            : !caughtUp &&
              !data.loading &&
              !data.error && (
                <div className="tasks-empty" role="status">
                  <ClipboardCheck size={30} data-hq-tone={placeTone('tasks')} />
                  <h3>
                    {searching || filters.length
                      ? uiText("No matching tasks")
                      : upcoming && day
                        ? 'Nothing scheduled for ' + dates.label(day)
                        : uiText("No tasks here yet")}
                  </h3>
                  <p>
                    {filters.length
                      ? uiText("Clear your filters to see more tasks.")
                      : searching
                        ? uiText("Try another title, tag or Bot.")
                        : uiText("Add a task above or check another view.")}
                  </p>
                  {filters.length > 0 && (
                    <button className="secondary" onClick={clearFilters}>
                      {uiText("Clear filters")}
                    </button>
                  )}
                  {searching && (
                    <button className="secondary" onClick={() => search('')}>
                      {uiText("Clear search")}
                    </button>
                  )}
                </div>
              ))}
        {!current && !expanded && !listing && !selection && <PageActionField page="tasks" query={query}
          search={search} create={!list || busy ? undefined : { label: placeholder, text: fields.title || '', limit: 200,
            write: title => { keepLiteral(false); change({ title }) },
            review: () => {
              if (proposed) {
                const { tags: parsed, ...patch } = proposed.fields
                change(patch)
                tags((parsed || []).join(', '))
              }
              expand(true)
              focus()
            } }} />}
      </div>
    </div>
  )
}
