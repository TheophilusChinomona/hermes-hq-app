import { searchRanges } from '../shared/searchText'
import { unfold } from './useFold'

// Retain rendered text and offsets while Find is open. A match may cross
// emphasis and links, but never the edge of a message or closed private details.
type Span = { node: Text; offset: number }
type Part = { text: string; nodes: Span[] }
type Hit = { range: Range; id: string; ordinal: number }
type Row = { parts?: Part[]; hits: Hit[] }

function readRow(row: HTMLElement) {
  const parts: Part[] = []
  for (const bubble of row.querySelectorAll(
    '.message.user .bubble > .user-content,.message.assistant:not(.has-error) .bubble > .markdown,' +
    '.result-stack,.message-note,.chat-update',
  )) {
    if (bubble.closest('.activity-group,[hidden],[aria-hidden="true"]')) continue
    const nodes: Span[] = []
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT)
    let block: Element | null = null
    let text = ''
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (
        !parent ||
        parent.closest(
          'button,.code-block > div,[hidden],[aria-hidden="true"],details:not([open]):not(.chat-update,.voice-record),.voice-record > summary,.katex-mathml,.sr-only',
        ) ||
        (!parent.closest('.chat-update:not([open]),.voice-record:not([open])') &&
          !parent.checkVisibility({ visibilityProperty: true }))
      )
        continue
      const current = parent.closest('p,li,pre,th,td,h1,h2,h3,h4,h5,h6')
      if (block && block !== current) text += '\n'
      block = current
      nodes.push({ node: node as Text, offset: text.length })
      text += node.textContent
    }
    parts.push({ text, nodes })
  }
  return parts
}

export function chatFindIndex(
  history: HTMLElement,
  report: (count: string) => void,
  reveal: (range: Range) => void,
) {
  let rows = new Map<HTMLElement, Row>()
  let term = ''
  let selected: Hit | undefined
  let before: HTMLElement | undefined
  const all = new Highlight()
  CSS.highlights.set('hq-results', all)

  function match(element: HTMLElement, row: Row) {
    row.hits = []
    if (!term) return
    row.parts ??= readRow(element)
    const id = element.dataset.history!
    for (const { text, nodes } of row.parts) {
      let start = 0
      for (const { from, to } of searchRanges(text, term)) {
        while (nodes[start + 1]?.offset <= from) start++
        let end = start
        while (nodes[end + 1]?.offset < to) end++
        const range = new Range()
        range.setStart(nodes[start].node, from - nodes[start].offset)
        range.setEnd(nodes[end].node, to - nodes[end].offset)
        row.hits.push({ range, id, ordinal: row.hits.length })
        all.add(range)
      }
    }
  }

  function display(step = 0) {
    let total = 0,
      index = -1,
      earlier = -1
    for (const [element, row] of rows) {
      if (element === before) earlier = total - 1
      if (selected && row.hits[selected.ordinal]?.id === selected.id) index = total + selected.ordinal
      total += row.hits.length
    }
    if (earlier >= 0) index = earlier
    if (index < 0) index = total - 1
    if (total) index = (index + step + total) % total
    let next: Hit | undefined
    let local = index
    for (const { hits } of rows.values()) {
      if (local < hits.length) {
        next = hits[local]
        break
      }
      local -= hits.length
    }
    report(total ? index + 1 + ' / ' + total : '0')
    if (selected === next && !step) return
    const move = step || next?.id !== selected?.id || next?.ordinal !== selected?.ordinal
    selected = next
    if (!next) {
      CSS.highlights.delete('hq-current')
      return
    }
    const active = new Highlight(next.range)
    active.priority = 1
    CSS.highlights.set('hq-current', active)
    // Reformatting a selected row may replace its Range. Keep the reader's
    // scroll position unless the occurrence or the navigation request changed.
    if (move) {
      const folded = next.range.startContainer.parentElement?.closest<HTMLDetailsElement>('details.chat-update,details.voice-record')
      if (folded && !folded.open) folded.open = true
      // The word may sit under the fold of a long message or code block.
      unfold(next.range.startContainer)
      reveal(next.range)
    }
  }

  function update(records: MutationRecord[]) {
    let reorder = false
    const dirty = new Set<HTMLElement>()
    for (const { target } of records) {
      if (target === history) reorder = true
      else {
        const element = target instanceof Element ? target : target.parentElement
        // A new turn moves the buttons under the last reply. Its text is the same.
        if (element?.closest('.message-actions')) continue
        const row = element?.closest<HTMLElement>('[data-history]')
        if (row && history.contains(row)) dirty.add(row)
      }
    }
    if (reorder) {
      const next = new Map<HTMLElement, Row>()
      for (const element of history.children) {
        if (!(element instanceof HTMLElement) || !element.hasAttribute('data-history')) continue
        const row = rows.get(element)
        if (!row) dirty.add(element)
        next.set(element, row ?? { hits: [] })
      }
      for (const [element, row] of rows) {
        if (!next.has(element)) for (const hit of row.hits) all.delete(hit.range)
      }
      rows = next
    }
    for (const element of dirty) {
      const row = rows.get(element)
      if (!row) continue
      for (const hit of row.hits) all.delete(hit.range)
      row.parts = undefined
      match(element, row)
    }
    if (term && (reorder || dirty.size)) display()
    if (before && rows.keys().next().value !== before) before = undefined
  }

  const observer = new MutationObserver(update)
  observer.observe(history, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['open', 'hidden', 'aria-hidden', 'style', 'class'],
  })
  for (const node of history.querySelectorAll<HTMLElement>(':scope > [data-history]'))
    rows.set(node, { hits: [] })

  function search(query: string, step = 0) {
    const value = query.trim()
    if (value === term && !step) return
    before = undefined
    update(observer.takeRecords())
    if (value !== term) {
      term = value
      selected = undefined
      CSS.highlights.delete('hq-current')
      all.clear()
      for (const [element, row] of rows) match(element, row)
    }
    display(step)
  }
  return {
    search,
    cancelPage() {
      before = undefined
    },
    startPage(query: string) {
      search(query)
      before = rows.keys().next().value
    },
    endPage() {
      update(observer.takeRecords())
      before = undefined
    },
    close() {
      observer.disconnect()
      CSS.highlights.delete('hq-results')
      CSS.highlights.delete('hq-current')
    },
  }
}
