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
  '(From the app, for conversation history only. The speech below may include requests that were declined.'
const cutNote = '(The earlier part of a long voice chat is left out.)'
const limit = 24000
const mark = '[Voice chat transcript'
export type VoiceRecord = { title: string; words: string; text: string; truncated: boolean }

function recognized(line: string) {
  if (line === nativeNote + endNote) return true
  const prefix = [nativeNote, note].find((p) => line.startsWith(p))
  if (!prefix || !line.endsWith(endNote)) return false
  const folded = line.slice(prefix.length, -endNote.length)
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

export function makeVoiceRecord(
  turns: Spoken[],
  elapsed: number,
  truncated = false,
  delegated: VoiceTurn[] = [],
  stopPhrases?: string[],
) {
  const settled: Spoken[] = []
  for (const { role, text } of turns) {
    const words = maskSecrets(text).replace(/\s+/gu, ' ').trim()
    if (!words) continue
    const previous = settled.at(-1)
    if (previous?.role === role) previous.text += ' ' + words
    else settled.push({ role, text: words })
  }
  if (!settled.some((line) => line.role === 'user' && !stopTalk(line.text, stopPhrases))) return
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
  // Only approved same-chat delegations whose exact words survived review
  // can mark original rows. Truncated records explicitly disable folding.
  const lines = body.map((line) => line.replace(/^User: /, 'You: ').replace(/^Voice assistant: /, 'Voice: '))
  const tags = truncated
    ? []
    : delegated.filter((turn) => turn.users.length && turn.answers.length && heard(turn, lines)).map(turnTag)
  const metadata = note + ' [folded: ' + (tags.join(',') || 'none') + ']' + endNote
  return parseVoiceRecord(
    [mark + ' · ' + duration + ']', metadata, '', ...(truncated ? [cutNote] : []), ...body].join('\n'),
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
function plainSpeech(row: Message, text = row.text) {
  if (!row.text || row.text.length > 1600 || /[\n\r/\\<>{}\[\]*`#|]|(?:^|\s)\S+\.\w{2,}\b/u.test(text))
    return false
  return Object.entries(row).every(
    ([key, value]) => plainFields.has(key) || !value || (Array.isArray(value) && !value.length),
  )
}

export type VoiceTurn = { users: string[]; answers: string[] }
const correction = '[Additional user correction]'
function turnTag(turn: VoiceTurn) {
  return [
    ...turn.users.map((text) => tag('u', normalized(text))),
    ...turn.answers.map((text) => tag('a', normalized(text))),
  ].join('+')
}

function heard(turn: VoiceTurn, lines: string[]) {
  const users = normalized(turn.users.join(' '))
  const answers = normalized(turn.answers.join(' '))
  if (!users || !answers) return false
  // A steering correction can be spoken during the assistant's response.
  // Compare both speakers in order, including the merged single-line form.
  for (let start = 0; start < lines.length; start++) {
    if (!lines[start].startsWith('You: ')) continue
    let user = '',
      answer = ''
    for (const line of lines.slice(start, start + 12)) {
      if (line.startsWith('You: ')) user = (user + ' ' + normalized(line.slice(5))).trim()
      else if (line.startsWith('Voice: ')) answer = (answer + ' ' + normalized(line.slice(7))).trim()
      else break
      if (!users.startsWith(user) || !answers.startsWith(answer)) break
      if (users === user && answers === answer) return true
    }
  }
  return false
}

// Fold only complete, unambiguous plain turns for presentation. Original rows,
// action targets, export and search stay intact. A hash alone never hides prose.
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
    const lines = record.text.split('\n\n').slice(1)
    const candidates = new Map<string, Message[] | undefined>()
    for (let j = i - 2; j >= Math.max(0, i - 200); j--) {
      const user = rows[j]
      if (user.voiceTitle) break
      if (user.role !== 'user') continue
      const turn: VoiceTurn = { users: [], answers: [] }
      let eligible = true
      for (let k = j; k < i && k - j < (tags ? 12 : 2); k++) {
        const row = rows[k]
        if (row.voiceTitle || row.text.length > 1600 || (row.role !== 'user' && row.role !== 'assistant'))
          break
        const parts =
          tags && row.role === 'user' ? row.text.split(correction).map((x) => x.trim()) : [row.text]
        if (parts.some((x) => !normalized(x))) break
        if (row.role === 'user') turn.users.push(...parts)
        else turn.answers.push(row.text)
        eligible &&= parts.every((part) => plainSpeech(row, part)) && !excluded.has(row.id)
        if (row.role !== 'assistant' || rows[k + 1].role !== 'user') continue
        const token = turnTag(turn)
        if (tags) {
          if (!tags.has(token)) continue
        } else if (
          !normalized(user.text).includes(' ') ||
          !user.time ||
          !row.time ||
          user.time > row.time ||
          row.time > record.time + 5000 ||
          user.time < record.time - (duration + 5) * 1000
        )
          continue
        if (!heard(turn, lines)) continue
        candidates.set(token, eligible && !candidates.has(token) ? rows.slice(j, k + 1) : undefined)
      }
    }
    for (const group of candidates.values()) {
      if (!group || group.some((row) => claimed.has(row.id))) continue
      counts.set(record.id, (counts.get(record.id) ?? 0) + group.length)
      for (const row of group) {
        claimed.add(row.id)
        if (!expanded.has(record.id)) hidden.add(row.id)
      }
    }
  }
  return { rows: hidden.size ? rows.filter((row) => !hidden.has(row.id)) : rows, counts }
}
