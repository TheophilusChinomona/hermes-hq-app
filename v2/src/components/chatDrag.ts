import { useMemo, useRef, type DragEvent } from 'react'
import { canReorder, movedItem, reorderedChats } from '../shared/chatOrder'
import { stringList } from '../shared/sync'
import { get } from '../store'
import { saveView } from './SessionView'

const type = 'application/x-hq-chat'
export type ChatLane = { id: string; keys: string[] }
export type ProjectDrop = (chat: string, project: string) => (() => void) | undefined

export function saveChatOrder(keys: string[], drawn: string[]) {
  const p = get().prefs.sessionPrefs
  saveView({
    chatOrder: reorderedChats({ saved: stringList(p.chatOrder, 5000), sortBy: p.sortBy, drawn, keys }),
    sortBy: 'manual',
  })
}

/**
 * Drags chats inside their group, and onto another project while the list is grouped by project. The handlers sit
 * on the list and mark its rows directly, so a drag never redraws the rows. A row takes part with `data-drag-chat`,
 * a project's section with the `data-project-group` of its heading.
 */
export function useChatDrag(on: boolean, lanes: ChatLane[], onProject?: ProjectDrop) {
  const latest = useRef({ on, lanes, onProject })
  latest.current = { on, lanes, onProject }
  return useMemo(() => {
    let dragged: string | undefined
    let marked: HTMLElement | undefined
    const mark = (element?: HTMLElement, value = '') => {
      if (marked && marked !== element) marked.removeAttribute('data-drop')
      marked = element
      if (element && element.getAttribute('data-drop') !== value) element.setAttribute('data-drop', value)
    }
    const rowAt = (e: DragEvent) =>
      (e.target as Element).closest<HTMLElement>('[data-drag-chat]') ?? undefined
    function target(e: DragEvent) {
      const { on, lanes, onProject } = latest.current
      if (!on || !dragged || !e.dataTransfer.types.includes(type)) return
      const section = (e.target as Element).closest<HTMLElement>('.section')
      const project = section?.querySelector('[data-project-group]')?.getAttribute('data-project-group')
      const move = project && onProject?.(dragged, project)
      if (move) return { element: section!, value: 'project', drop: move }
      const row = rowAt(e),
        over = row?.dataset.dragChat
      if (!row || !over || over === dragged) return
      // A pinned chat can also be listed in its own group. Move it where it was dragged.
      const lane = lanes.find((item) => item.keys.includes(dragged!) && item.keys.includes(over))
      if (!lane) return
      const from = lane.keys.indexOf(dragged),
        to = lane.keys.indexOf(over)
      const drawn = lanes.flatMap((item) => item.keys)
      return {
        element: row,
        value: from < to ? 'after' : 'before',
        drop: () => saveChatOrder(movedItem(lane.keys, from, to), drawn),
      }
    }
    const end = () => {
      dragged = undefined
      mark()
    }
    return {
      onDragStart(e: DragEvent) {
        const key = rowAt(e)?.dataset.dragChat
        if (!latest.current.on || !key) return
        dragged = key
        e.dataTransfer.setData(type, key)
        e.dataTransfer.effectAllowed = 'move'
      },
      onDragOver(e: DragEvent) {
        if (!dragged) return
        const place = target(e)
        mark(place?.element, place?.value)
        if (!place) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      },
      onDragLeave(e: DragEvent) {
        if (dragged && !e.currentTarget.contains(e.relatedTarget as Node | null)) mark()
      },
      onDrop(e: DragEvent) {
        const place = target(e)
        end()
        if (!place) return
        e.preventDefault()
        place.drop()
      },
      onDragEnd: end,
    }
  }, [])
}

export { canReorder }
