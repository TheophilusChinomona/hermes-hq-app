import { useEffect, useRef } from 'react'
import { get, useHQ } from '../store'
import { alertsOn } from '../shared/notifications'
import { planReminders, readReceipts, reminderLife, type TaskReceipt } from '../shared/taskReminders'
import { canOpenWork } from '../shared/availability'

const event = 'hq.tasks.changed'
export function refreshTaskReminders() {
  if(window.hq?.utility)void window.hq.windowAction({action:'focusOwner',intent:{type:'tasksChanged'}}).catch(()=>{})
  window.dispatchEvent(new Event(event))
}

// Only the local primary HQ store is shared between these Bots. Keep reminder
// identities scoped to this app profile, and never persist task titles.
export function useTaskReminders() {
  const available = useHQ(
    (s) => canOpenWork(s.host, 'tasks') && s.bots.some((bot) => bot.id === 'default' && !bot.members),
  )
  const system=useHQ(s=>s.host?.quitReminders)
  const active = useHQ((s) => alertsOn(s.prefs, 'default', 'tasks'))
  const zone = useHQ((s) => s.prefs.timezone)
  const previews = useHQ((s) => s.prefs.showBody)
  const previous = useRef(Promise.resolve())
  const local = useHQ((s) => !!s.host && s.host.gatewayName === undefined)
  useEffect(() => {
    if (!local||window.hq?.utility) return
    const profile = 'default',
      key = 'hq.tasks.delivered'
    const enabled = available && active
    let closed = false,
      version = 0,
      queued = false,
      timer: number | undefined
    function save(receipts: TaskReceipt[]) {
      localStorage.setItem(key, JSON.stringify(receipts))
    }
    async function run() {
      queued = false
      if (closed) return
      const ticket = version
      let delay = 60000
      const stale = () => closed || ticket !== version
      try {
        const tasks = enabled ? await window.hq.call('taskReminders', { profile, previews }) : []
        if (stale()) return
        const now = Date.now()
        const receipts = readReceipts(localStorage.getItem(key))
        const plan = planReminders(tasks, receipts, zone, now)
        const delivered=new Set(system&&(available||!active)?await window.hq.call('reminderSchedule',{rows:plan.schedule}).catch(()=>[]):[])
        if(stale())return
        delay = plan.delay
        for (const id of plan.clear) {
          if (stale()) return
          await window.hq.call('notify', { profile, task: id, category: 'tasks', title: '', detail: '' })
        }
        if (stale()) return
        if (receipts.length) save(plan.keep)
        for (const task of plan.send) {
          if (stale() || !alertsOn(get().prefs, profile, 'tasks')) return
          if(!delivered.has(task.id))await window.hq.call('notify', {
            profile,
            task: task.id,
            category: 'tasks',
            title: 'Task reminder',
            detail:
              previews && get().prefs.showBody && task.title
                ? task.title
                : 'Open Tasks to review your deadline.',
            expires: task.at + reminderLife,
          })
          // Record each accepted alert before a second edit, focus or wake can
          // reconcile it, even if the next alert fails.
          plan.keep.push([task.id, task.at])
          save(plan.keep)
        }
      } catch {
        /* Missing or unavailable add-on. Check again on focus. */
      } finally {
        if (enabled && !stale()) timer = window.setTimeout(refresh, Math.max(100, delay))
      }
    }
    function refresh() {
      if (closed) return
      ++version
      window.clearTimeout(timer)
      if (queued) return
      queued = true
      previous.current = previous.current.then(run, run)
    }
    refresh()
    if (enabled) {
      window.addEventListener('focus', refresh)
      window.addEventListener(event, refresh)
    }
    const stop = window.hq.listen((ev) => {
      if (enabled && ev.kind === 'awake') refresh()
    })
    return () => {
      closed = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(event, refresh)
      stop()
    }
  }, [system,local, available, zone, active, previews])
}
