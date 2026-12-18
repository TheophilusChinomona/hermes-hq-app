import type { CanonicalSessionListRow } from '../../vendor/hermes/gateway-contract.generated'
import { searchRanges, searchText } from './searchText'
import { cleanPreviewText } from '../hq/bot-preview'

export type SessionMatch = {
  row: CanonicalSessionListRow
  // Excerpts belong to this search. They must never replace the saved chat preview.
  excerpt: string
  archived?: true
}
export type SessionMatches = { matches: SessionMatch[]; partial: boolean }

export function sessionMatchesText(row: CanonicalSessionListRow, query: string, bot = '') {
  const text = searchText(query.trim())
  return [bot, row.title, row.root_title, row.id, row.session_id, row.resolved_id, row.cwd, row.workspace,
    cleanPreviewText(row.preview), cleanPreviewText(row.last_reply)]
    .some(value => typeof value === 'string' && searchText(value).includes(text))
}

// Only public message text reaches the excerpt. Match the remaining words
// after stripping metadata, so a hidden term cannot make the chat discoverable.
export function searchExcerpt(raw: string, query: string) {
  const value = raw.replace(/>>>|<<</g, '').replace(/(?:^|\n)@file:[^\n]*/g, '')
  if (/^\s*(?:[{\[]\s*["{]|<tool[_-]?(?:call|result)|(?:function|arguments|tool_calls?)\s*:)/i.test(value) ||
      /"(?:tool_call_id|arguments|tool_calls|function_call)"\s*:/.test(value)) return ''
  const clean = cleanPreviewText(value.replace(/^\s*\d+\s*(?:[|│→]\s*|\t)/gm, ''))
    .replace(/\s+/g,' ').trim()
  const words = query.trim().split(/\s+/).filter(Boolean)
  const folded = searchText(clean)
  if (!words.length || words.some(token => !searchText(token) || !folded.includes(searchText(token)))) return ''
  const word = words.find(token => token.length > 1) ?? words[0]
  const chars = Array.from(clean)
  if (chars.length <= 140) return clean
  const at = word ? searchRanges(clean, word, true)[0]?.from ?? -1 : -1
  const start = Math.max(0, Array.from(clean.slice(0, Math.max(0, at))).length - 20)
  const end = start + (start ? 138 : 139)
  return (start ? '…' : '') + chars.slice(start, end).join('').trim() + (chars.length > end ? '…' : '')
}

// Keep local title, ID, folder and preview matches first. For message-only
// results prefer matching all words, then interleave equally ranked Bots.
export function searchRank(query: string, excerpt: string, order: number) {
  const words = searchText(query).split(/\s+/).filter(Boolean)
  const text = searchText(excerpt)
  const count = words.filter(word => text.includes(word)).length
  return (count === words.length ? 0 : count ? 1 : 2) * 1000 + order
}
