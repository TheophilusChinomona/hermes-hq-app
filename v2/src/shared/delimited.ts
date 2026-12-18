// Limit rendering to small, regular tables. Malformed and oversized documents
// still have the original text view. Parsed content is always rendered as text.
export function parseTable(text: string, sep: ',' | '\t') {
  if (!text || text.length > 512 * 1024) return
  const rows: string[][] = []
  let width = 0
  let line: string[] = [],
    value = '',
    quoted = false,
    closed = false
  const data = text.replace(/^\uFEFF/, '')
  for (let i = 0; i <= data.length; i++) {
    const c = data[i]
    if (quoted) {
      if (c === undefined) return
      if (c !== '"') value += c
      else if (data[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (c === sep || c === '\r' || c === '\n' || c === undefined) {
      // A closing newline terminates a record. A second newline is a blank record.
      if (c === undefined && !line.length && !value && !closed) break
      line.push(value)
      if (line.length > 80) return
      value = ''
      closed = false
      if (c !== sep) {
        if (c === '\r' && data[i + 1] === '\n') i++
        if (rows.length >= 10000) return
        if (line.length > 1 || line[0]) {
          width ||= line.length
          if (line.length !== width) return
        }
        rows.push(line)
        line = []
      }
    } else if (closed) return
    else if (c === '"' && !value) quoted = true
    else value += c
  }
  if (rows.length < 2 || width < 2) return
  for (const row of rows) if (row.length === 1) row.push(...Array<string>(width - 1).fill(''))
  return { header: rows[0], rows: rows.slice(1) }
}

// Keep each field intact, including embedded tabs, quotes and line breaks.
export function tableText(rows: string[][], separator: ',' | '\t' = '\t') {
  const field = (value: string) =>
    value.includes(separator) || /[\n\r"]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
  return rows.map((row) => row.map(field).join(separator)).join('\n')
}
