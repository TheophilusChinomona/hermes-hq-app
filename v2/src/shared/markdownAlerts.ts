import type { Blockquote, Root, RootContent } from 'mdast'

// GitHub's boxes: a quote whose first line is only [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION].
export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'
const mark = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i

function markQuote(quote: Blockquote) {
  const first = quote.children[0]
  const lead = first?.type === 'paragraph' ? first.children[0] : undefined
  const found = lead?.type === 'text' ? mark.exec(lead.value) : undefined
  if (first?.type !== 'paragraph' || lead?.type !== 'text' || !found) return
  // "[!TIP] **Words**" on one line is an ordinary quote.
  const rest = lead.value.slice(found[0].length)
  const next = first.children[1]
  if (!rest && next && next.type !== 'break' && !found[0].endsWith('\n')) return
  if (rest) lead.value = rest
  else first.children.splice(0, next?.type === 'break' ? 2 : 1)
  if (!first.children.length) quote.children.shift()
  quote.data = { ...quote.data, hProperties: { dataAlert: found[1].toLowerCase() } } as Blockquote['data']
}

export function remarkAlerts() {
  const visit = (node: Root | RootContent) => {
    if (node.type === 'blockquote') markQuote(node)
    if ('children' in node) for (const child of node.children) visit(child as RootContent)
  }
  return visit as (tree: Root) => void
}
