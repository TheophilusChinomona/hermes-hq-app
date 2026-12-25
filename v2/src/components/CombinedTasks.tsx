import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Circle, CircleCheck, RefreshCw } from 'lucide-react'
import type { TaskSourceRow, TaskSourceSnapshot } from '../shared/combinedTasks'
import type { TaskList } from '../shared/tasks'
import { taskCalendar } from '../shared/taskSchedule'
import { taskGroups, type TaskView } from '../shared/taskViews'
import { errorText } from '../shared/identity'
import { useHQ } from '../store'
import { TaskNavigation, viewTitle } from './TaskNavigation'
import { TaskRowCopy } from './TaskRowCopy'
import { useToday } from './useToday'
import { Button, Section, useMedia } from './ui'
import './tasks.css'
import './combinedTasks.css'

const status = {
  offline: 'Offline', unavailable: 'Gateway unavailable · Refresh task sources', disabled: 'Tasks is off',
  unsupported: 'Tasks is not supported on this gateway',
  denied: 'Sign in again or request access', addon: 'Install or update the HQ add-on', busy: 'Waiting for other gateways',
}
const listKey = (owner: string, id: string) => JSON.stringify([owner, id])
export function CombinedTasks({ source, titleSlot }: { source: string; titleSlot: HTMLSpanElement | null }) {
  const [sources, setSources] = useState<TaskSourceRow[]>([])
  const [snapshots, setSnapshots] = useState<Record<string, TaskSourceSnapshot>>({})
  const [error, fail] = useState('')
  const [query, search] = useState('')
  const [view, select] = useState<TaskView>('today')
  const [opening, setOpening] = useState('')
  const generation = useRef(0)
  const wide = useMedia('(min-width: 840px)')
  const language = useHQ(s => s.prefs.language)
  const zone = useHQ(s => s.prefs.timezone)
  const today = useToday(zone)
  const dates = useMemo(() => taskCalendar(language, zone), [language, zone, today])
  const read = useCallback(async (row: TaskSourceRow, tick: number) => {
    setSnapshots(prior => { const next = { ...prior }; delete next[row.token]; return next })
    const result = await window.hq.call('combinedTaskRead', { token: row.token }).catch(() => ({ state: 'unavailable' as const }))
    if (generation.current === tick) setSnapshots(prior => ({ ...prior, [row.token]: result }))
  }, [])
  const refresh = useCallback(async () => {
    const tick = ++generation.current
    setSnapshots({}); fail('')
    try {
      const rows = await window.hq.call('combinedTaskSources', undefined)
      if (tick !== generation.current) return
      const visible = source === 'combined' ? rows : rows.filter(row => row.id === source)
      setSources(visible)
      if (!visible.length) fail('This gateway is no longer available. Choose another task source.')
      await Promise.all(visible.map(row => read(row, tick)))
    } catch (error) { if (tick === generation.current) fail(errorText(error)) }
  }, [source, read])
  useEffect(() => {
    void refresh()
    const stop = window.hq.listen(event => { if (event.kind === 'combinedTasksChanged') void refresh() })
    const visible = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      generation.current++; stop(); document.removeEventListener('visibilitychange', visible)
      void window.hq.call('combinedTaskClose', undefined).catch(() => {})
    }
  }, [refresh])
  const navigation: TaskList = { rev: 0, tasks: [], sections: sources.flatMap(row => {
    const snapshot = snapshots[row.token]
    return snapshot?.state === 'online' ? (snapshot.list.sections ?? []).map(section => ({
      ...section, id: listKey(row.id, section.id), name: section.name + ' · ' + row.name,
    })) : []
  }) }
  const selectedList = view.startsWith('list:') ? navigation.sections?.find(section => 'list:' + section.id === view) : undefined
  const heading = selectedList?.name ?? viewTitle(view) ?? 'Choose a list'
  const online = sources.filter(row => snapshots[row.token]?.state === 'online').length
  const nav = <TaskNavigation list={navigation} dates={dates} active={view} busy={false} pending={false} heading={wide ? undefined : heading}
    switchView={select} launch={() => {}} />
  return <div className="combined-tasks">
    {titleSlot && createPortal(<>{wide ? <span>{heading}</span> : nav}
      <Button plain icon={RefreshCw} label={uiText("Refresh combined tasks")} onClick={() => void refresh()} /></>, titleSlot)}
    <div className="combined-tasks-controls">
      <p role="status">{online} of {sources.length} gateways · Read only</p>
      <input type="search" aria-label={uiText("Search combined tasks")} placeholder={uiText("Search tasks")} value={query} onChange={e => search(e.target.value)} />
    </div>
    {error && <p role="alert">{errorWords(error)}</p>}
    <div className="tasks-layout">
      {wide && nav}
      <div className="combined-tasks-results">
        {!sources.length && !error && <p role="status">{uiText("Loading task sources…")}</p>}
        {sources.map(row => {
          const snapshot = snapshots[row.token]
          const list = snapshot?.state === 'online' ? snapshot.list : undefined
          const localList = list?.sections?.find(section => 'list:' + listKey(row.id, section.id) === view)
          const groups = list ? taskGroups(list, localList ? `list:${localList.id}` : view.startsWith('list:') ? 'all' : view,
            query, dates, id => id) : []
          const filteredOut = view.startsWith('list:') && !localList
          return <section className="combined-task-source" key={row.token} aria-label={'Tasks on ' + row.name}>
            <h3>{row.name}</h3>
            {!snapshot || snapshot.state !== 'online' ? <div className="combined-task-status" role="status">
              <span>{snapshot ? status[snapshot.state] : 'Loading tasks…'}</span>
              {snapshot && <button onClick={() => void (snapshot.state === 'unavailable' ? refresh() : read(row, generation.current))}>{uiText("Retry")}</button>}
            </div> : filteredOut ? null : groups.length ? groups.map((group, index) => <Section key={index} title={group.label}>
              {group.rows.map(task => <div key={task.id} className={'task-row' + (task.status === 'done' ? ' completed' : '')}>
                <span className="combined-task-state" aria-label={task.status === 'done' ? uiText("Completed") : 'Not completed'}>
                  {task.status === 'done' ? <CircleCheck size={20} /> : <Circle size={20} />}
                </span>
                <button data-task={listKey(row.id, task.id)} disabled={!!opening} onClick={async () => {
                  setOpening(row.token); fail('')
                  try { await window.hq.call('combinedTaskOpen', { token: row.token, id: task.id, rev: task.rev }) }
                  catch (error) { fail(errorText(error)); await read(row, generation.current) }
                  finally { setOpening('') }
                }}>
                  <TaskRowCopy task={task} description={[
                    row.name, task.who !== 'me' && task.bot && (task.who === 'together' ? 'With ' : '') + task.bot,
                    list?.sections?.find(section => section.id === task.section)?.name,
                    task.repeat, ...(task.tags?.map(tag => '#' + tag) ?? []),
                  ].filter(Boolean).join(' · ')} />
                  {task.due && <small className="task-due">{dates.label(task.due)}</small>}
                </button>
              </div>)}
              {(group.more ?? 0) > 0 && group.view && <button onClick={() => select(('list:' + listKey(row.id, group.view!.slice(5))) as TaskView)}>{uiText("Show")} {group.more} {uiText("more")}</button>}
            </Section>) : <p className="combined-task-status">{uiText("No tasks in this view")}</p>}
          </section>
        })}
      </div>
    </div>
  </div>
}
