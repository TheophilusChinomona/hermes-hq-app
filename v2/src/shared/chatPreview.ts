import { cleanPreviewText } from '../hq/bot-preview'
import { scheduled, silentRun, wakeup } from './conversationText'
import { processNotice } from './backgroundText'
import { chunks } from './chat-steps'
import type { Message } from './types'
import { memoAsText } from './voiceMemo'
import { displayMetadata } from './reactions'

// Use the same settled bubbles as the chat. A delivery, a folded exchange or
// an action's boilerplate can be newer than the last reply meant for the person.
export function lastShownMessage(rows: Message[], includeUser = false) {
  const { groups } = chunks(rows, true)
  for (let i = groups.length - 1; i >= 0; i--) {
    const m = groups[i].message
    if (!m || m.pending || m.delivery || m.commentary || m.stopped || (m.author && !m.roomThread)) continue
    if (m.role !== 'assistant' && !(includeUser && m.role === 'user')) continue
    const shown = memoAsText(m)
    if (shown.update || !cleanPreviewText(shown.text)) continue
    return shown
  }
}

// A folded exchange can contain an ordinary-looking assistant reply meant
// for another Bot. Use the chat's grouping. A scheduled report the chat keeps
// collapsed is not unread. One it opens, because it asks something, is.
export function unreadMessages(rows: Message[]) {
  return alertMessages(rows).filter(m => m.update?.kind !== 'job' || !!(m.update.question || m.update.attention))
}

// Messages worth a notification: also any scheduled report with something to
// read, even when it shares a disclosure with other activity.
export function alertMessages(rows: Message[]) {
  const messages: Message[] = []
  for (const group of chunks(rows, true).groups) {
    for (const { message: m } of group.activity ?? [group]) {
      if (!m || m.pending || m.delivery || m.commentary || m.stopped || m.voiceTitle || m.author) continue
      if (m.update?.kind === 'job') {
        if (!m.update.silent && readableReport(m.update.title, m.text)) messages.push(m)
      } else if (!group.activity && (m.role === 'error' || m.role === 'user' ||
          (m.role === 'assistant' && !silentRun(m.text)) || m.update?.kind === 'command')) {
        messages.push(m)
      }
    }
  }
  return messages
}

// A turn another Bot started streams its answer before the gateway stores that
// it went to that Bot alone. Stored rows carry the decision; words never do.
export function withheldTurn(rows: Record<string, unknown>[], run?: string, row?: number) {
  return rows.some(stored => {
    const meta = displayMetadata(stored.display_metadata)
    return meta.bot_reply_withheld === true && stored.role === 'assistant' &&
      (row !== undefined && stored.row_id === row || !!run && meta.silence_admission_id === run)
  })
}

// An incomplete local transcript can start with the answer to a Bot DM.
// Only an exact match can veto an alert. Older history may lag the socket.
export function replyForPerson(rows: Message[], id:string, text:string) {
  const last=rows.findLast(m=>m.role==='assistant' && !m.pending && !m.commentary)
  if(!last || (id.startsWith('row:') ? id!==last.id : !text || last.text!==text))return true
  return alertMessages(rows).some(m=>m.id===last.id)
}

/** What the latest finished turn left for the person, or `none` when it left nothing. */
export function finishedReply(rows: Message[]): { kind: 'reply' | 'failed' | 'none'; text: string } {
  const last = rows.findLast(m => (m.role === 'assistant' || m.role === 'error' || m.update?.kind === 'job') && !m.pending && !m.commentary)
  if (!last || unreadMessages(rows).at(-1)?.id !== last.id) return { kind: 'none', text: '' }
  return { kind: last.role === 'error' ? 'failed' : 'reply', text: last.text }
}

export function unreadTime(rows: Message[], more: boolean) {
  const last = unreadMessages(rows).at(-1)
  // Unknown times or incomplete history cannot disprove a new reply.
  return last ? last.time || undefined : more ? undefined : 0
}

function readableReport(title: string, body: string) {
  const text = body.trim()
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  if (!text || key(text) === key(title)) return false
  const lead = /^([^\n:]+):\s*/.exec(text)
  const words = lead && key(lead[1]) === key(title) ? text.slice(lead[0].length) : text
  return !!words && !silentRun(words) && !wakeup(words) && !botSender.test(words)
}

const botSender = /^\[?Message from (?:agent '|🤖)/i

// A closed window may read only the roster. Be conservative when it omits
// its preview or provides text without an identifiable background marker.
export function quietPreview(raw: string) {
  const text = raw.trim()
  const job = scheduled(text)
  return job ? !job.questions || !readableReport(job.title, job.body) : silentRun(text) || !!wakeup(text) ||
    botSender.test(text) || processNotice(text) || /^\[ASYNC DELEGATION(?: BATCH)?\b/.test(text)
}
