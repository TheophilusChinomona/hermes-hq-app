import { uiText } from '../shared/localization'
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { set } from '../store'
import { chatFindIndex } from './chatFindIndex'
import type { transcriptScroll } from './transcriptScroll'
import { Button } from './ui'
import './chatFind.css'

export function ChatFind({
  request,
  scroll,
  earlier,
  paging,
  onClose,
}: {
  request: { selection: string }
  scroll: ReturnType<typeof transcriptScroll>
  earlier?: () => Promise<void>
  paging: boolean
  onClose?: () => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const [query, search] = useState(request.selection)
  const [count, report] = useState('0')
  const index = useRef<ReturnType<typeof chatFindIndex> | undefined>(undefined)
  useLayoutEffect(() => {
    // Find can open in the same commit as Chat, before sibling refs attach.
    const pane = field.current?.closest('.chat')?.querySelector<HTMLElement>('.transcript')
    const history = pane?.querySelector<HTMLElement>('.chat-history')
    if (!history || !pane) return
    const current = chatFindIndex(history, report, (range) => {
      const box = scroll.center(pane, range)
      const horizontal = range.startContainer.parentElement?.closest('pre,.table-scroll')
      if (horizontal)
        horizontal.scrollLeft +=
          box.left - horizontal.getBoundingClientRect().left - horizontal.clientWidth / 2
    })
    index.current = current
    return () => {
      index.current = undefined
      current.close()
    }
  }, [scroll])
  useLayoutEffect(() => {
    if (request.selection) {
      search(request.selection)
      window.getSelection()?.removeAllRanges()
    }
    field.current?.focus()
    field.current?.select()
  }, [request])
  useLayoutEffect(() => {
    if (!query.trim()) return index.current?.search('')
    // Defer a broad scan off the input event. Enter and the arrows flush
    // the current field value immediately, even during a burst of edits.
    const timer = setTimeout(() => index.current?.search(query), 80)
    return () => clearTimeout(timer)
  }, [query, scroll])
  function move(step: number) {
    index.current?.search(query, step)
  }
  async function load() {
    if (!earlier || paging) return
    const current = index.current
    current?.startPage(query)
    await earlier()
    if (current === index.current) current?.endPage()
  }
  const close = () => {
    if (onClose) return onClose()
    set({ find: false })
    document.getElementById('composer')?.focus({ preventScroll: true })
  }
  return (
    <div className="find-bar" role="search" aria-label={uiText("Find in chat")}>
      <Search size={16} />
      <input
        ref={field}
        aria-label={uiText("Find in chat")}
        value={query}
        placeholder={uiText("Find in chat")}
        onChange={(e) => {
          index.current?.cancelPage()
          search(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) move(e.shiftKey ? 1 : -1)
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
      />
      <small role="status">{count}</small>
      {earlier && (
        <button
          className="link"
          disabled={paging}
          title={uiText("Search earlier messages")}
          onClick={() => void load()}
        >
          {uiText("Earlier")}
        </button>
      )}
      <Button
        plain
        disabled={count === '0'}
        icon={ChevronUp}
        label={uiText("Previous match")}
        onClick={() => move(-1)}
      />
      <Button plain disabled={count === '0'} icon={ChevronDown} label={uiText("Next match")} onClick={() => move(1)} />
      <Button plain icon={X} label={uiText("Close find")} onClick={close} />
    </div>
  )
}
