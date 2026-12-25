import { useRef, type HTMLAttributes } from 'react'
import type { TaskChange } from '../shared/taskActions'
import type { HQTask } from '../shared/tasks'

type Ranked = Pick<HQTask, 'id' | 'rev' | 'position' | 'created_at'> & { status?: string }
import { taskPosition } from '../shared/taskViews'

export function taskMove(rows: Ranked[], from: number, to: number) {
  if (!rows[from] || !rows[to] || from === to) return []
  const ordered = rows.slice()
  ordered.splice(to, 0, ...ordered.splice(from, 1))

  // Usually only the dragged task needs a new position. For equal or adjacent
  // floats, widen towards the nearest gap that fits in one atomic HQ batch.
  for (let count = 1; count <= Math.min(ordered.length, 200); count++) {
    for (const start of [to, to - count + 1]) {
      const end = start + count
      if (start < 0 || end > ordered.length) continue
      const next = end < ordered.length ? taskPosition(ordered[end]) : undefined
      const left = start ? taskPosition(ordered[start - 1]) : (next ?? count + 1) - count - 1
      const right = next ?? left + count + 1
      const step = (right - left) / (count + 1)
      if (step <= 0) continue
      const items = []
      let previous = left
      for (let i = start; i < end; i++) {
        const { id, rev } = ordered[i]
        const position = left + (i - start + 1) * step || step / 2
        if (!(previous < position && position < right)) break
        items.push({ id, rev, fields: { position } })
        previous = position
      }
      if (items.length === count) return items
    }
  }
  throw new Error('Too many tasks share this position. Move the task to the start or end of the group.')
}

export function useTaskOrder({
  enabled,
  apply,
  focus,
  fail,
}: {
  enabled: boolean
  apply: (change: TaskChange, message: string) => Promise<boolean>
  focus: (id: string) => void
  fail: (message: string) => void
}) {
  const dragging = useRef<Ranked | null>(null)
  async function move(rows: Ranked[], from: number, to: number) {
    if (!enabled || rows[from]?.status === 'done') return
    try {
      const items = taskMove(rows, from, to)
      if (items.length && (await apply({ kind: 'batch', items }, `Moved to ${to + 1} of ${rows.length}`)))
        focus(rows[from].id)
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not reorder tasks.')
    }
  }
  function row(rows: Ranked[], index: number): HTMLAttributes<HTMLDivElement> {
    if (!enabled || rows.length < 2 || rows[index].status === 'done') return {}
    return {
      draggable: true,
      'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
      onKeyDown(event) {
        if (event.defaultPrevented || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        void move(rows, index, index + (event.key === 'ArrowUp' ? -1 : 1))
      },
      onDragStart(event) {
        dragging.current = rows[index]
        event.dataTransfer.setData('application/x-hq-task', 'move')
        event.dataTransfer.effectAllowed = 'move'
      },
      onDragOver(event) {
        // The original object must still be in this group after any refresh.
        const from = dragging.current ? rows.indexOf(dragging.current) : -1
        if (from === -1 || from === index) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        event.currentTarget.dataset.drop = from < index ? 'after' : 'before'
      },
      onDragLeave(event) {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
          delete event.currentTarget.dataset.drop
      },
      onDrop(event) {
        delete event.currentTarget.dataset.drop
        const from = dragging.current ? rows.indexOf(dragging.current) : -1
        if (from === -1) return
        event.preventDefault()
        dragging.current = null
        void move(rows, from, index)
      },
      onDragEnd() {
        dragging.current = null
      },
    }
  }
  return { row, move }
}
