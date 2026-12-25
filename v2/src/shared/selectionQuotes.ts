// Quotes are ordinary draft text, not a second hidden reply slot. Preserve selected whitespace.
export function appendSelectionQuote(draft: string, fragment: string, reply = '') {
  if (!fragment.trim()) return draft
  const separator = !draft || draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n'
  return draft + separator + fragment.replace(/\r\n?/g, '\n').split('\n').map(line => '> ' + line).join('\n') + '\n\n' + reply
}

export type QuoteRect = { left: number; top: number; right: number; bottom: number }
export function quotePlacement(lines: QuoteRect[], bounds: QuoteRect, width: number, height: number) {
  const glyphs = lines.filter(r => r.right > r.left && r.bottom > r.top)
  if (!glyphs.length || width > bounds.right - bounds.left || height > bounds.bottom - bounds.top) return
  const top = Math.min(...glyphs.map(r => r.top)), bottom = Math.max(...glyphs.map(r => r.bottom))
  if (bottom <= bounds.top || top >= bounds.bottom) return
  const above = top - height - 8 >= bounds.top
  const y = above ? top - height - 8 : bottom + 8
  if (y + height > bounds.bottom) return
  const edge = above ? glyphs.reduce((a,b) => a.top < b.top ? a : b) : glyphs.reduce((a,b) => a.bottom > b.bottom ? a : b)
  const middle = (edge.top + edge.bottom) / 2
  const near = glyphs.filter(r => r.top < middle && r.bottom > middle)
  const center = (Math.min(...near.map(r => r.left)) + Math.max(...near.map(r => r.right))) / 2
  return { left: Math.max(bounds.left, Math.min(center - width / 2, bounds.right - width)), top: y }
}

// Deliberately keep outgoing text literal except for block quotes at a line boundary.
// This does not turn user-authored HTML, tables or code into executable/rich markup.
export function userQuoteBlocks(text: string) {
  const blocks: {text: string; quote: boolean}[] = []
  let fence: {char:string; length:number} | undefined
  const lines = text.split('\n')
  for (let i=0; i<lines.length; i++) {
    const line=lines[i], match=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line), marker=match?.[1]
    const quoted=!fence && /^ {0,3}>(?: |$)/.test(line)
    if (marker) {
      if (!fence) fence={char:marker[0],length:marker.length}
      else if(marker[0]===fence.char && marker.length>=fence.length && !match![2].trim()) fence=undefined
    }
    const value=quoted ? line.replace(/^ {0,3}> ?/,'') : line
    const previous=blocks.at(-1)
    if(previous?.quote===quoted) previous.text+='\n'+value
    else {
      if(previous && !previous.quote) previous.text+='\n'
      blocks.push({text:(!quoted && previous ? '\n' : '')+value,quote:quoted})
    }
  }
  return blocks
}
