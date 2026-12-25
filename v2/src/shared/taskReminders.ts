import type { ReminderTask } from './tasks'
import { taskCalendar } from './taskSchedule'

// Old receipts were pairs. A withdrawn alert still counts as delivered for
// the same deadline when the task is reopened or the Mac comes back online.
export type TaskReceipt = [id: string, at: number, withdrawn?: boolean]
export const reminderLife = 86400000
const limit = 60
const late = 90000
/** Local Hermes keeps its original key, so an update never repeats an alert. */
export function reminderReceiptKey(host: { gatewayName?: string; gatewayId?: string; favoriteAccountDigest?: string }) {
  return host.gatewayName === undefined
    ? 'hq.tasks.delivered'
    : 'hq.tasks.delivered:' + (host.gatewayId || host.favoriteAccountDigest || 'remote')
}
export function readReceipts(text: string | null): TaskReceipt[] {
  try {
    const rows = JSON.parse(text || '[]')
    if (Array.isArray(rows))
      return rows.flatMap((row): TaskReceipt[] =>
        Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[1])
          ? [[row[0], row[1], row[2] === true]]
          : [],
      )
  } catch {
    /* Ignore damaged receipts. */
  }
  return []
}

export function planReminders(tasks: ReminderTask[], receipts: TaskReceipt[], zone: string, now: number) {
  const calendar = taskCalendar('', zone, new Date(now))
  const due = new Map<string, { id: string; title: string; at: number }>()
  let delay = 60000
  for (const t of tasks) {
    const at = calendar.reminder({ ...t, status: 'open', who: 'me' })
    if (!t.id || !Number.isFinite(at)) continue
    due.set(t.id, { id: t.id, title: t.title, at })
    if (at > now) delay = Math.min(delay, at - now)
  }
  const clear = new Set<string>()
  const keep: TaskReceipt[] = []
  const seen = new Set<string>()
  const active = new Set<string>()
  for (const [id, at, withdrawn] of receipts) {
    const current = due.get(id)?.at === at
    if (current) seen.add(id)
    if (withdrawn || !current || at <= now - reminderLife) {
      if (!withdrawn) clear.add(id)
      if (at >= now - late && at <= now) keep.push([id, at, true])
    } else {
      keep.push([id, at])
      active.add(id)
    }
  }
  // The cap limits simultaneous alerts. An older day's alerts should never
  // consume all the slots for the next meeting. Keep existing alerts on ties.
  const selected = [...due.values()]
    .filter((t) => active.has(t.id) || (!seen.has(t.id) && t.at <= now && t.at >= now - late))
    .sort(
      (a, b) =>
        b.at - a.at || Number(active.has(b.id)) - Number(active.has(a.id)) || a.id.localeCompare(b.id),
    )
    .slice(0, limit)
  const chosen = new Set(selected.map((task) => task.id))
  for (let i = keep.length - 1; i >= 0; i--) {
    const [id, at, withdrawn] = keep[i]
    if (withdrawn || chosen.has(id)) continue
    clear.add(id)
    if (at >= now - late) keep[i][2] = true
    else keep.splice(i, 1)
  }
  const send = selected.filter((t) => !active.has(t.id))
  const future=[...due.values()].filter(d=>d.at>now).sort((a,b)=>a.at-b.at).slice(0,limit)
  // A reminder delivered while HQ was quit may be older than the short
  // desktop catch-up interval. Keep its current identity for a click without
  // redisplaying it. The system receives only a hash of the task and deadline.
  const prior=[...due.values()].filter(d=>d.at<=now&&d.at>now-reminderLife&&!chosen.has(d.id)&&!seen.has(d.id))
    .sort((a,b)=>b.at-a.at).slice(0,limit-selected.length)
  return { keep, clear, send, delay, schedule:[...selected,...prior,...future] }
}
