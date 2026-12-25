import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { TaskList } from './shared/tasks'

// One Tasks read shared by every task card in the window. It is kept only
// while such a card is mounted, and follows the ordinary task change events.
let owner = ''
let list: TaskList | undefined
let reading = false
let again = false
let at = 0
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())

function publish(scope: string, next: TaskList) {
  if (scope !== owner || (list && !next.offline && next.rev < list.rev)) return
  list = next
  notify()
}

function read() {
  if (!listeners.size) return
  if (reading) { again = true; return }
  reading = true
  again = false
  at = Date.now()
  const scope = owner
  void window.hq.call('tasks', { profile: 'default' })
    .then(next => publish(scope, next))
    // Without an answer the cards stay as they are.
    .catch(() => {})
    .finally(() => {
      reading = false
      if (again) read()
    })
}
const focus = () => { if (Date.now() - at >= 30000) read() }

function subscribe(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener('hq.tasks.changed', read)
    window.addEventListener('focus', focus)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    // A card replaced in the same commit keeps the copy.
    queueMicrotask(() => {
      if (listeners.size) return
      window.removeEventListener('hq.tasks.changed', read)
      window.removeEventListener('focus', focus)
      list = undefined
      again = false
    })
  }
}

export function useCardTasks(scope: string, enabled: boolean, id: string, rev: unknown) {
  const listen = useCallback((listener: () => void) => enabled ? subscribe(listener) : () => {}, [enabled])
  const current = useSyncExternalStore(listen, () => enabled && owner === scope ? list : undefined)
  useEffect(() => {
    if (!enabled) return
    if (owner !== scope) {
      owner = scope
      list = undefined
      if (reading) again = true
    }
    // A copy that predates this card cannot answer for it.
    const item = list?.tasks.find(t => t.id === id)
    if (list ? !item || (typeof rev === 'number' && item.rev < rev) : !reading) read()
  }, [scope, enabled, id, rev])
  const put = useCallback((next: TaskList) => publish(scope, next), [scope])
  return [current, put] as const
}
