import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { set } from '../store'
import { searchRanges } from '../shared/searchText'
import type { Message } from '../shared/types'
import { Button } from './ui'
import './chatFind.css'

// Locate text as rendered. An occurrence may span a link or emphasis, but
// never two messages. CSS highlights preserve React's text nodes and selection.
type Hit = { range: Range; key: string; query: string }
function matches(container: HTMLElement, query: string) {
  const hits: Hit[] = []
  if (!query.trim()) return hits
  for (const bubble of container.querySelectorAll(
    '.message.user .bubble > .user-content,.message.user .memo-playback details[open] > p[data-transcript],.message.assistant:not(.has-error) .bubble > .markdown',
  )) {
    if (bubble.closest('.activity-group,[hidden],[aria-hidden="true"]')) continue
    const row = bubble.closest<HTMLElement>('[data-mid]')?.dataset.mid
    const part = bubble.closest('.memo-playback') ? 'memo' : 'words'
    let ordinal = 0
    let text = ''
    const nodes: { node: Text; offset: number }[] = []
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT)
    let block: Element | null = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (!parent || parent.closest('button,.code-block > div,[hidden],[aria-hidden="true"],details:not([open]),.voice-record > summary,.katex-mathml')) continue
      const currentBlock = parent.closest('p,li,pre,th,td,h1,h2,h3,h4,h5,h6')
      if (block && block !== currentBlock) text += '\n'
      block = currentBlock
      nodes.push({ node: node as Text, offset: text.length })
      text += node.textContent
    }
    let start = 0
    for (const {from, to} of searchRanges(text, query.trim())) {
      while (nodes[start + 1]?.offset <= from) start++
      let end = start
      while (nodes[end + 1]?.offset < to) end++
      const range = new Range()
      range.setStart(nodes[start].node, from - nodes[start].offset)
      range.setEnd(nodes[end].node, to - nodes[end].offset)
      hits.push({range, query, key: JSON.stringify([row,part,ordinal++])})
    }
  }
  return hits
}

export function ChatFind({
  request,
  rows,
  content,
  scroller,
  earlier,
  paging,
}: {
  request: { selection: string }
  rows: Message[]
  content: RefObject<HTMLDivElement | null>
  scroller: RefObject<HTMLDivElement | null>
  earlier?: () => Promise<void>
  paging: boolean
}) {
  const field = useRef<HTMLInputElement>(null)
  const [query, search] = useState(request.selection)
  const [hits, save] = useState<Hit[]>([])
  const selected = useRef<Hit | undefined>(undefined)
  const [disclosures, changed] = useState(0)
  const [match, go] = useState(0)
  const countBefore = useRef<number | undefined>(undefined)
  const index = hits.length ? (((hits.length - 1 - match) % hits.length) + hits.length) % hits.length : -1
  const current = hits[index]?.range
  useLayoutEffect(() => { selected.current = hits[index] }, [hits,index])
  useLayoutEffect(() => {
    const root = content.current
    const onToggle = (event: Event) => {
      if (event.target instanceof Element && event.target.matches('.memo-playback details,.voice-record'))
        changed(i => i+1)
    }
    root?.addEventListener('toggle', onToggle, true)
    return () => root?.removeEventListener('toggle', onToggle, true)
  }, [content])
  useLayoutEffect(() => {
    if (request.selection) {
      search(request.selection)
      go(0)
      window.getSelection()?.removeAllRanges()
    }
    field.current?.focus()
    field.current?.select()
  }, [request])
  useLayoutEffect(() => {
    if (!content.current) return
    const ranges = matches(content.current, query)
    const all = new Highlight()
    for (const { range } of ranges) all.add(range)
    CSS.highlights.set('hq-results', all)
    save(ranges)
    if (countBefore.current !== undefined) {
      if (ranges.length > countBefore.current) go(countBefore.current)
      countBefore.current = undefined
    } else if (selected.current?.query === query) {
      // Incoming messages and disclosures must not move a selection to another row.
      const keep = ranges.findIndex(hit => hit.key === selected.current?.key)
      go(keep === -1 ? 0 : ranges.length - keep - 1)
    }
    return () => {
      CSS.highlights.delete('hq-results')
    }
  }, [rows, content, query, disclosures])
  useLayoutEffect(() => {
    const el = scroller.current
    if (!current || !el) return
    const active = new Highlight(current)
    active.priority = 1
    CSS.highlights.set('hq-current', active)
    const box = current.getBoundingClientRect()
    const viewport = el.getBoundingClientRect()
    el.scrollTop += box.top - viewport.top + (box.height - viewport.height) / 2
    const horizontal = current.startContainer.parentElement?.closest('pre,.table-scroll')
    if (horizontal)
      horizontal.scrollLeft += box.left - horizontal.getBoundingClientRect().left - horizontal.clientWidth / 2
    return () => {
      CSS.highlights.delete('hq-current')
    }
  }, [current, scroller])
  async function load() {
    if (!earlier || paging) return
    countBefore.current = hits.length
    await earlier()
    requestAnimationFrame(() => {
      countBefore.current = undefined
    })
  }
  const close = () => {
    set({ find: false })
    document.getElementById('composer')?.focus({ preventScroll: true })
  }
  return (
    <div className="find-bar" role="search" aria-label="Find in chat">
      <Search size={16} />
      <input
        ref={field}
        aria-label="Find in chat"
        value={query}
        placeholder="Find in chat"
        onChange={(e) => {
          countBefore.current = undefined
          search(e.target.value)
          go(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) go((i) => i + (e.shiftKey ? -1 : 1))
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
      />
      <small role="status">{hits.length ? index + 1 + ' / ' + hits.length : '0'}</small>
      {earlier && (
        <button
          className="link"
          disabled={paging}
          title="Search earlier messages"
          onClick={() => void load()}
        >
          Earlier
        </button>
      )}
      <Button
        plain
        disabled={!hits.length}
        icon={ChevronUp}
        label="Previous match"
        onClick={() => go((i) => i + 1)}
      />
      <Button
        plain
        disabled={!hits.length}
        icon={ChevronDown}
        label="Next match"
        onClick={() => go((i) => i - 1)}
      />
      <Button plain icon={X} label="Close find" onClick={close} />
    </div>
  )
}
