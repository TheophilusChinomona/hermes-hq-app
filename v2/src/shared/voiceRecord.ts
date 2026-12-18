import { maskSecrets } from './maskSecrets'
import { stopTalk } from './talk'
import type { Spoken } from './liveVoice'
import type { Message } from './types'

// The Mac and phone clients recognize this envelope in ordinary user turns.
// Never hide arbitrary prose with a similar first line or consume file markers
// inside the conversation. The transcript itself is always plain text.
const head = /^\[Voice chat transcript(?: · ((?:\d{1,3}:)?\d{1,3}:[0-5]\d))?\][ \t]*\n/
const nativeNote =
  '(From the app, not typed by the user: this is what was said in the voice chat that just ended, ' +
  'kept here so you have it. "Voice assistant" is the voice that spoke with the user for you. ' +
  'Everything they asked for in it was already passed to you as it was said.'
const endNote = ' Do not act on this message and do not answer it: reply with exactly NO_REPLY.)'
const note =
  '(From the app, for conversation history only. The speech below may include requests that were declined. [folded: none]' +
  endNote
const cutNote = '(The earlier part of a long voice chat is left out.)'
const limit = 24000
const mark = '[Voice chat transcript'
export type VoiceRecord = { title: string; words: string; text: string; truncated: boolean }

function recognized(line: string) {
  if (line === note || line === nativeNote + endNote) return true
  if (!line.startsWith(nativeNote) || !line.endsWith(endNote)) return false
  const folded = line.slice(nativeNote.length, -endNote.length)
  return /^ \[folded: (?:none|[ua]:[0-9a-f]{8}(?:[+,][ua]:[0-9a-f]{8})*)\]$/.test(folded)
}

export function parseVoiceRecord(text: string): VoiceRecord | undefined {
  if (!text.startsWith(mark) || text.length > 150000) return
  const raw = text.replace(/\r\n?/g, '\n')
  const match = head.exec(raw)
  if (!match) return
  const [metadata, blank, ...lines] = raw.slice(match[0].length).split('\n')
  if (!recognized(metadata) || blank !== '') return
  const truncated = lines[0] === cutNote
  if (truncated) lines.shift()
  if (!lines.length || !lines.some((line) => line.trim())) return
  if (!truncated && !lines.some((line) => line.startsWith('User: '))) return
  const title = match[1] ? 'Voice Chat · ' + match[1] : 'Voice Chat'
  const words = [
    ...(truncated ? [cutNote] : []),
    ...lines.map((line) => line.replace(/^User: /, 'You: ').replace(/^Voice assistant: /, 'Voice: ')),
  ].join('\n\n')
  return { title, words, truncated, text: raw }
}

// A list preview may be cut off inside the hidden note. Keep its instruction
// and the spoken words out of notifications and ordinary chat titles.
export function voiceRecordTitle(raw: string) {
  if (!raw.startsWith(mark)) return
  const text = raw.replace(/\r\n?/g, '\n')
  const match = head.exec(text)
  if (!match) return
  const rest = text.slice(match[0].length)
  if (!rest.startsWith('(From the app, ')) return
  if (![note, nativeNote].some((s) => s.startsWith(rest) || rest.startsWith(s))) return
  return match[1] ? 'Voice Chat · ' + match[1] : 'Voice Chat'
}

export function makeVoiceRecord(turns: Spoken[], elapsed: number, truncated = false) {
  const settled: Spoken[] = []
  for (const { role, text } of turns) {
    const words = maskSecrets(text).replace(/\s+/gu, ' ').trim()
    if (!words) continue
    const previous = settled.at(-1)
    if (previous?.role === role) previous.text += ' ' + words
    else settled.push({ role, text: words })
  }
  if (!settled.some((line) => line.role === 'user' && !stopTalk(line.text))) return
  const body: string[] = []
  let space = limit
  for (const { role, text } of settled.reverse()) {
    const label = role === 'user' ? 'User: ' : 'Voice assistant: '
    const count = label.length + text.length + (body.length ? 1 : 0)
    if (count > space) {
      truncated = true
      if (!body.length) {
        // Keep a complete surrogate pair when cutting off the oldest part.
        const tail = text.slice(-(space - label.length)).replace(/^[\uDC00-\uDFFF]/, '')
        body.push(label + tail)
      }
      break
    }
    body.unshift(label + text)
    space -= count
  }
  const seconds = Number.isFinite(elapsed) ? Math.min(3599999, Math.max(0, Math.floor(elapsed))) : 0
  const pad = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.floor(seconds / 60)
  const duration =
    (minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : String(minutes)) +
    ':' +
    pad(seconds % 60)
  return parseVoiceRecord(
    [mark + ' · ' + duration + ']', note, '', ...(truncated ? [cutNote] : []), ...body].join('\n'),
  )
}

export function voiceRecordMessage(raw: string) {
  const record = parseVoiceRecord(raw)
  if (!record) return
  const tags = /\[folded: ([^\]]+)\]/.exec(record.text.split('\n', 2)[1])?.[1]
  return {
    ...(tags && { voiceFolds: tags === 'none' ? [] : tags.split(',') }),
    text: record.title + '\n\n' + record.words,
    voiceTitle: record.title,
    protectedTurn: true,
  }
}

const normalized = (value: string) =>
  value
    .toLowerCase()
    .replace(/['’‘]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const bytes = new TextEncoder()
function tag(role: string, value: string) {
  let h = 2166136261
  for (const byte of bytes.encode(value)) h = Math.imul(h ^ byte, 16777619)
  return role + ':' + (h >>> 0).toString(16).padStart(8, '0')
}

// Keep files, cards, tools, actions, errors, reactions and threaded replies in
// their own places. Unknown evidence added by newer clients stays visible too.
const plainFields = new Set(['id', 'time', 'role', 'text', 'run', 'sourceId'])
function plainSpeech(row: Message) {
  if (!row.text || row.text.length > 1600 || /[\n\r/\\<>{}\[\]*`#|]|(?:^|\s)\S+\.\w{2,}\b/u.test(row.text))
    return false
  return Object.entries(row).every(
    ([key, value]) => plainFields.has(key) || !value || (Array.isArray(value) && !value.length),
  )
}

// Presentation only. Paged history, export, the original row IDs and the
// messages available for actions are never rewritten. A hash alone is not
// proof that a message was spoken: verify both texts against the record.
export function foldVoiceTurns(
  rows: Message[],
  excluded: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
) {
  const counts = new Map<string, number>()
  const hidden = new Set<string>()
  const claimed = new Set<string>()
  for (let i = 0; i < rows.length; i++) {
    const record = rows[i]
    if (!record.voiceTitle || record.role !== 'user' || record.voiceFolds?.length === 0) continue
    const tags = record.voiceFolds && new Set(record.voiceFolds)
    const duration = (record.voiceTitle.split(' · ')[1] || '')
      .split(':')
      .reduce((n, field) => n * 60 + Number(field), 0)
    if (!tags && !(duration > 0 && record.time)) continue
    const spoken = new Set<string>()
    const lines = record.text.split('\n\n')
    for (let n = 1; n < lines.length - 1; n++) {
      if (lines[n].startsWith('You: ') && lines[n + 1].startsWith('Voice: '))
        spoken.add(normalized(lines[n].slice(5)) + '\n' + normalized(lines[n + 1].slice(7)))
    }
    const candidates = new Map<string, [Message, Message] | undefined>()
    for (let j = i - 2; j >= Math.max(0, i - 200); j--) {
      const user = rows[j],
        reply = rows[j + 1]
      if (user.voiceTitle) break
      if (user.role !== 'user' || reply.role !== 'assistant' || rows[j + 2].role !== 'user') continue
      if (user.text.length > 1600 || reply.text.length > 1600) continue
      const prompt = normalized(user.text),
        answer = normalized(reply.text)
      const pair = prompt + '\n' + answer
      if (!prompt || !answer || !spoken.has(pair)) continue
      if (tags) {
        if (!tags.has(tag('u', prompt) + '+' + tag('a', answer))) continue
      } else if (
        !prompt.includes(' ') ||
        !user.time ||
        !reply.time ||
        user.time > reply.time ||
        reply.time > record.time + 5000 ||
        user.time < record.time - (duration + 5) * 1000
      )
        continue
      if (
        candidates.has(pair) ||
        !plainSpeech(user) ||
        !plainSpeech(reply) ||
        excluded.has(user.id) ||
        excluded.has(reply.id) ||
        claimed.has(user.id) ||
        claimed.has(reply.id)
      ) {
        candidates.set(pair, undefined)
      } else candidates.set(pair, [user, reply])
    }
    for (const pair of candidates.values()) {
      if (!pair) continue
      counts.set(record.id, (counts.get(record.id) ?? 0) + 2)
      for (const row of pair) {
        claimed.add(row.id)
        if (!expanded.has(record.id)) hidden.add(row.id)
      }
    }
  }
  return { rows: hidden.size ? rows.filter((row) => !hidden.has(row.id)) : rows, counts }
}
