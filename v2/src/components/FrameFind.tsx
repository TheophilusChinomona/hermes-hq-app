import { useEffect, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { uiText } from '../shared/localization'
import { searchRanges } from '../shared/searchText'
import { Button } from './ui'

/** Find on a still page. The frame has no scripts, so HQ marks the parts itself. */
export function FrameFind({
  frame,
  loaded,
  close,
}: {
  /** Counts the copies drawn, so words are looked for again in a new one. */ loaded: number
  frame: RefObject<HTMLIFrameElement | null>
  close: () => void
}) {
  const [query, search] = useState('')
  const [found, match] = useState<Element[]>([])
  const [at, go] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  useEffect(() => {
    const body = frame.current?.contentDocument?.body
    const words = query.trim().toLocaleLowerCase()
    const holds = (el: Element) =>
      !/^(?:style|script|title)$/i.test(el.localName) &&
      (el.textContent ?? '').toLocaleLowerCase().includes(words)
    // The smallest part that holds the words, never the boxes around it.
    match(
      !body || !words
        ? []
        : Array.from(body.querySelectorAll('*'))
            .slice(0, 5000)
            .filter(
              (el) => holds(el) && el.getClientRects().length > 0 && !Array.from(el.children).some(holds),
            ),
    )
    go(0)
  }, [query, frame, loaded])
  useEffect(() => {
    const target = found[at] as HTMLElement | undefined
    if (!target?.style) return
    const { outline, outlineOffset } = target.style
    target.style.setProperty('outline', '3px solid #bf8000', 'important')
    target.style.outlineOffset = '-2px'
    target.scrollIntoView({ block: 'center' })
    return () => {
      target.style.outline = outline
      target.style.outlineOffset = outlineOffset
    }
  }, [found, at])
  const next = (by: number) => found.length && go((at + by + found.length) % found.length)
  return (
    <FindBar
      field={field}
      query={query}
      search={search}
      at={at}
      count={found.length}
      next={next}
      close={close}
    />
  )
}

/** Find in a page's source, marked the way Find marks a chat. */
export function SourceFind({ text, close }: { text: RefObject<HTMLElement | null>; close: () => void }) {
  const [query, search] = useState('')
  const [found, match] = useState<Range[]>([])
  const [at, go] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  useEffect(() => {
    const node = text.current?.firstChild
    const words = query.trim()
    match(
      !node || !words
        ? []
        : [...searchRanges(node.textContent ?? '', words)].slice(0, 2000).map(({ from, to }) => {
            const range = new Range()
            range.setStart(node, from)
            range.setEnd(node, to)
            return range
          }),
    )
    go(0)
  }, [query, text])
  useEffect(() => {
    const range = found[at]
    const pane = text.current
    if (!range || !pane) return
    CSS.highlights.set('hq-source', new Highlight(range))
    const box = range.getBoundingClientRect(),
      view = pane.getBoundingClientRect()
    pane.scrollTop += box.top - view.top - view.height / 2
    pane.scrollLeft += Math.min(0, box.left - view.left) || Math.max(0, box.right - view.right)
    return () => void CSS.highlights.delete('hq-source')
  }, [found, at])
  const next = (by: number) => found.length && go((at + by + found.length) % found.length)
  return (
    <FindBar
      field={field}
      query={query}
      search={search}
      at={at}
      count={found.length}
      next={next}
      close={close}
    />
  )
}

function FindBar({
  field,
  query,
  search,
  at,
  count,
  next,
  close,
}: {
  field: RefObject<HTMLInputElement | null>
  query: string
  search: (text: string) => void
  at: number
  count: number
  next: (by: number) => void
  close: () => void
}) {
  return (
    <div className="file-tools">
      <input
        ref={field}
        className="field"
        type="search"
        value={query}
        placeholder={uiText('Find on page')}
        aria-label={uiText('Find on page')}
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') next(e.shiftKey ? -1 : 1)
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}
      />
      <span role="status">
        {count ? at + 1 : 0} / {count}
      </span>
      <Button label={uiText('Previous match')} icon={ChevronUp} plain onClick={() => next(-1)} />
      <Button label={uiText('Next match')} icon={ChevronDown} plain onClick={() => next(1)} />
      <Button label={uiText('Close find')} icon={X} plain onClick={close} />
    </div>
  )
}
