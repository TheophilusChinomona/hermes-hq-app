import { tableText } from './delimited'

export const noReplyValue = (value: string) => /^(?:[-–—?]|n\/a|NA)?$/i.test(value.trim())

// Replies often express prices, percentages, durations and counts as formatted
// text. Keep the displayed words intact and use their magnitude only to sort.
export function replyMagnitude(value: string) {
  const number = value.trim().match(/^([+−-]?)\s*[$€£¥]?\s*([+−-]?)(\d[\d,]*(?:\.\d+)?|\.\d+)(?:[eE]([+-]?\d+))?\s*(bn|k|K|M|B)?(.*)$/u)
  if (!number) return
  const [, sign, afterCurrency, digits, exponent, unit, rest] = number
  const multiplier = /^\p{L}/u.test(rest) ? 1
    : unit === 'M' ? 1e6 : unit === 'B' || unit === 'bn' ? 1e9 : unit ? 1e3 : 1
  const amount = Number(digits.replaceAll(',','') + (exponent ? 'e' + exponent : '')) * multiplier
  if (Number.isFinite(amount)) return /[-−]/.test(sign + afterCurrency) ? -amount : amount
}

export type ColumnAlignment = 'right'|'center'|'left'
export function replyMarkdown(rows: string[][], alignments: ColumnAlignment[]) {
  if (!rows[0]?.length) return ''
  const line = (cells:string[]) => '| ' + cells.join(' | ') + ' |'
  const body = rows.map(row => line(rows[0].map((_,i) =>
    (row[i] ?? '').replace(/[\t\r\n]+/g,' ').replaceAll('\\', '\\\\').replaceAll('|', '\\|'))))
  body.splice(1, 0, line(rows[0].map((_,i)=>alignments[i]==='right'?'---:':alignments[i]==='center'?':---:':'---')))
  return body.join('\n')
}

// The spreadsheet file is data. Keep signed numbers numeric and mark other
// formula-like fields as text, even when their prefix follows whitespace.
export function replyCSV(rows: string[][]) {
  return tableText(rows.map(row=>row.map(value=>{
    const text = value.trimStart()
    if (!/^[=+@-]/.test(text)) return value
    if (/^[+-](?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trimEnd()))
      return value
    return "'" + value
  })), ',')
}
