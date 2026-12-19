// A preview only. Reference links, list continuations and footnotes can
// change earlier blocks, so the completed reply always uses one document.
type Stream = {
  text: string
  line: number
  fence: string
  blocks: { start: number; text: string }[]
  start: number
}

// Text-only previews omit link targets. Escaped parentheses and nested
// destinations must agree with the guard used after a pause in the stream.
export function previewWords(text: string) {
  let start = 0, words = ''
  for (let at = text.indexOf(']'); at >= 0; at = text.indexOf(']', at + 1)) {
    if (text[at + 1] === ':') return { words: words + text.slice(start, at + 1), partial: true }
    if (text[at + 1] !== '(') continue
    words += text.slice(start, at + 1)
    let depth = 1
    at += 2
    while (at < text.length && depth) {
      if (text[at] === '\\') at++
      else if (text[at] === '(') depth++
      else if (text[at] === ')') depth--
      at++
    }
    if (depth) return { words, partial: true }
    start = at--
  }
  return { words: words + text.slice(start), partial: false }
}

export function streamMarkdown(text: string, previous?: Stream): Stream {
  // A replacement or a public-text correction must drop the old preview now.
  const prior = previous && text.startsWith(previous.text) ? previous : undefined
  let line = prior?.line ?? 0
  let fence = prior?.fence ?? ''
  const start = prior?.start ?? 0
  let boundary = start
  let blocks = prior?.blocks ?? []
  // Inspect each complete line once, even for a long single-line code example.
  for (let end = text.indexOf('\n', prior?.text.length ?? 0); end !== -1; end = text.indexOf('\n', line)) {
    const value = text.slice(line, end)
    const edge = /^ {0,3}(`{3,}|~{3,})/.exec(value)?.[1]
    if (fence) {
      if (edge?.startsWith(fence) && value.trim() === edge) {
        fence = ''
        boundary = end + 1
      }
    } else if (edge) {
      fence = edge
      boundary = line
    } else if (!value.trim()) boundary = end + 1
    line = end + 1
  }
  if (boundary > start) {
    const complete = text.slice(start, boundary)
    if (complete.trim()) blocks = [...blocks, { start, text: complete }]
  }
  return { text, line, fence, blocks, start: boundary }
}
