import { useRef, type HTMLAttributes } from 'react'
import type { HQTask } from '../shared/tasks'

/** In Upcoming, a task dropped on another day, in the list or on the week, moves to that day and keeps its time. */
export function useDayDrag({
  enabled,
  find,
  dayOf,
  drop,
}: {
  enabled: boolean
  /** The task as it is now. It may have changed while it was being dragged. */
  find: (id: string) => HQTask | undefined
  dayOf: (task: HQTask) => string
  drop: (task: HQTask, day: string) => void
}) {
  const dragging = useRef<string | undefined>(undefined)
  const held = () => {
    const task = dragging.current === undefined ? undefined : find(dragging.current)
    return task?.status === 'done' ? undefined : task
  }
  function row(task: HQTask, order: HTMLAttributes<HTMLDivElement>): HTMLAttributes<HTMLDivElement> {
    if (!enabled || task.status === 'done') return order
    return {
      ...order,
      draggable: true,
      onDragStart(event) {
        dragging.current = task.id
        event.dataTransfer.setData('application/x-hq-task', 'move')
        event.dataTransfer.effectAllowed = 'move'
        order.onDragStart?.(event)
      },
      onDragEnd(event) {
        dragging.current = undefined
        order.onDragEnd?.(event)
      },
    }
  }
  function day(key: string): HTMLAttributes<HTMLElement> {
    if (!enabled || !key) return {}
    return {
      onDragOver(event) {
        const task = held()
        // A place inside its own day belongs to the manual order.
        if (!task || dayOf(task) === key) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        event.currentTarget.dataset.dropDay = 'true'
      },
      onDragLeave(event) {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
          delete event.currentTarget.dataset.dropDay
      },
      onDrop(event) {
        delete event.currentTarget.dataset.dropDay
        const task = held()
        dragging.current = undefined
        if (!task || dayOf(task) === key) return
        event.preventDefault()
        drop(task, key)
      },
    }
  }
  return { row, day, enabled }
}
