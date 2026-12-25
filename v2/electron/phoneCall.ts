import { randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { activeCall, phoneText, type PhoneLine, type PhoneCall, type CallQuestion } from '../src/shared/phone'
import {
  ownerPrefix,
  answerPrefix,
  PhoneDenied,
  phoneID,
  digest,
  samplehost,
  safePhoneText,
  ringSeconds,
  callSeconds,
  list,
  strings,
} from './samplehost'

type Row = Record<string, unknown>
type Question = CallQuestion & { tools: string[] }
export type StopReason = 'owner' | 'limit' | 'failed' | 'interrupted'
export type StoredCall = {
  call: PhoneCall
  root: string
  control?: string
  leg?: string
  conversation?: string
  answered?: string[]
  notes?: PhoneLine[]
  asked?: Question
  hangup?: string
  stopReason?: StopReason
  stopAccepted?: boolean
  stopRequested?: number
  seenAlive?: boolean
  pickedUp?: boolean
  humanDetected?: boolean
  machineDetected?: boolean
  settledAt?: number
  changedAt?: number
  guidance?: { fingerprint: string; command: string; question?: Question }
  credential: string
}
const date = (raw: unknown) => {
  const time = string(raw).trim().replace(' ', 'T')
  const ms = Date.parse(time + (/(Z|[+-]\d\d:?\d\d)$/i.test(time) ? '' : 'Z'))
  return Number.isFinite(ms) ? ms : undefined
}
const normalized = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const questionKey = (q: Pick<CallQuestion, 'question' | 'choices'>) =>
  digest([normalized(q.question), q.choices])
function questions(message: Row) {
  return list(message.tool_calls).flatMap((tool) => {
    const fn = record(tool.function)
    if (fn.name !== 'ask_owner' || !phoneID(tool.id)) return []
    try {
      const body = record(typeof fn.arguments === 'string' ? JSON.parse(fn.arguments) : fn.arguments)
      const question = safePhoneText(body.question, 600)
      if (!question) return []
      const choices = [
        ...new Set(
          strings(body.choices)
            .map((c) => safePhoneText(c, 140))
            .filter(Boolean),
        ),
      ].slice(0, 8)
      return [{ id: tool.id, question, choices }]
    } catch {
      return []
    }
  })
}
export function phoneTranscript(messages: Row[], stored: StoredCall) {
  const sorted = messages.map((m) => ({ m, at: date(m.sent_at) || date(m.created_at) }))
  // A page may be newest first with some undated turns. Keep those turns
  // beside their neighbors instead of reversing the entire conversation.
  const dated = sorted.filter((m) => m.at != null)
  if (dated.length && dated[0].at! > dated.at(-1)!.at!) sorted.reverse()
  let previousTime = dated.length ? Math.min(dated[0].at!, dated.at(-1)!.at!) : undefined
  for (const m of sorted) previousTime = m.at ??= previousTime
  if (dated.length) sorted.sort((a, b) => a.at! - b.at!)
  const lines: PhoneLine[] = []
  const asked = new Map<string, Question>()
  const answered = new Set(stored.answered)
  let pending: Question | undefined
  for (const { m, at } of sorted) {
    if (m.role !== 'assistant' && m.role !== 'user') continue
    const text = safePhoneText(m.text || m.content, 4000)
      .replace(/<\/?(?:emotion|break|pause)\b[^>]*>/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
    if (text) lines.push({ speaker: m.role === 'assistant' ? 'Assistant' : 'Recipient', text, at })
    if (m.role === 'assistant')
      for (const q of questions(m)) {
        // A webhook receipt is not an answer. Only a reply acknowledged on this Mac can close a question.
        const key = questionKey(q)
        // Older records stored just the normalized wording.
        if (answered.has(key) || answered.has(normalized(q.question))) {
          pending = undefined
          continue
        }
        const previous = asked.get(key)
        if (previous) {
          if (!previous.tools.includes(q.id)) previous.tools.push(q.id)
        } else asked.set(key, { ...q, id: digest([stored.call.id, q.id, key]), tools: [q.id] })
        pending = asked.get(key)
      }
  }
  lines.push(...(stored.notes || []))
  if (lines.every((l) => l.at != null)) lines.sort((a, b) => a.at! - b.at!)
  // Answered questions never stay in the list, so the rest are the ones nobody answered.
  return { lines: lines.slice(-1500), pending, open: [...asked.values()].map((q) => q.question) }
}

function phoneEvents(rows: Row[], stored: StoredCall) {
  return rows
    .flatMap((row) => {
      const envelope = record(row.payload),
        data = record(envelope.payload ?? envelope)
      if (
        [row, envelope, data].some(
          (part) =>
            (part.call_leg_id && part.call_leg_id !== stored.leg) ||
            (part.call_control_id && part.call_control_id !== stored.control),
        )
      )
        return []
      return [
        {
          name: string(row.name || envelope.event_type),
          at: date(row.occurred_at || envelope.occurred_at),
          result: string(data.result).toLowerCase(),
          cause: string(data.hangup_cause).toLowerCase(),
        },
      ]
    })
    .sort((a, b) => (a.at || 0) - (b.at || 0))
}
export const phoneDeadline = (call: PhoneCall) => call.created + (ringSeconds + callSeconds) * 1000
export const awaitingStop = (stored: StoredCall) =>
  stored.stopAccepted && Date.now() - (stored.stopRequested ?? stored.call.created) < 15000

function voicemailGreeting({ text }: PhoneLine) {
  return (
    /record your message|(?:at|after) the (?:beep|tone)|please leave a message|leave (?:your message|a message (?:at|after))/i.test(
      text,
    ) ||
    /reached (?:the )?voicemail|voice mail(?:box| system)|mailbox is full|automatic voice message|voice messaging system/i.test(
      text,
    ) ||
    /person you are (?:calling|trying to reach) is not available|subscriber you have dialed|(?:(?:not available|unable|unavailable) to|can['’]t|cannot) take your call/i.test(
      text,
    )
  )
}

export function outcome(stored: StoredCall, status: Row | undefined, events: Row[]) {
  const call = stored.call
  const rows = phoneEvents(events, stored)
  const pickup = rows.find((e) => e.name === 'call.answered')
  const hangup = rows.find((e) => e.name === 'call.hangup')
  const assistant = rows.findLast((e) => e.name.startsWith('call.conversation.'))
  const failed = assistant?.name === 'call.conversation.start_failed' || stored.stopReason === 'failed'
  const recipient = call.transcript.filter((l) => l.speaker === 'Recipient')
  const detection = rows.filter((e) => /^call\.machine\.(premium\.)?detection\.ended$/.test(e.name))
  if (detection.some((e) => e.result.startsWith('human'))) stored.humanDetected = true
  if (
    detection.some((e) => e.result.startsWith('machine')) ||
    rows.some(
      (e) => /^call\.machine\.(premium\.)?greeting\.ended$/.test(e.name) && e.result === 'beep_detected',
    )
  )
    stored.machineDetected = true
  const humanConversation = stored.humanDetected && recipient.length >= 3
  const voicemail =
    stored.machineDetected ||
    (!humanConversation && (call.state === 'voicemail' || recipient.slice(0, 2).some(voicemailGreeting)))
  if (status?.is_alive === true) stored.seenAlive = true
  if (pickup || recipient.length || voicemail) stored.pickedUp = true
  const duration =
    typeof status?.call_duration === 'number' &&
    Number.isFinite(status.call_duration) &&
    status.call_duration >= 0
      ? Math.round(status.call_duration)
      : undefined
  // A later status may count ringing time while its event page is unavailable.
  // Keep an explicit outcome until there is actual pickup or speech.
  const definiteFailure = !stored.pickedUp && ['busy', 'declined', 'failed', 'missed'].includes(call.state)
  const answered = stored.pickedUp || (!definiteFailure && (duration ?? call.duration ?? 0) > 0)
  const providerEnd = hangup?.at || date(status?.end_time)
  const ended = providerEnd || call.ended
  // A new leg can briefly report is_alive=false before ringing. A matching
  // hangup or end_time is decisive, even in that window.
  const ringing =
    !stored.seenAlive &&
    !stored.conversation &&
    !answered &&
    !stored.hangup &&
    Date.now() - call.created < (ringSeconds + 10) * 1000
  if (!hangup && !ended && (status?.is_alive !== false || ringing)) {
    if (!stored.stopReason) {
      if (failed) stored.stopReason = 'failed'
      else if (
        assistant?.name === 'call.conversation.ended' &&
        assistant.at &&
        Date.now() - assistant.at >= 15000
      )
        stored.stopReason = 'interrupted'
      else if (Date.now() >= phoneDeadline(call)) stored.stopReason = 'limit'
    }
    if (stored.stopReason || stored.hangup) {
      call.state = 'ending'
      stored.asked = undefined
      call.question = undefined
    } else if (answered || stored.conversation) {
      call.state = 'talking'
      // The provider's clock can differ from this Mac's.
      const now = Date.now()
      call.answered = pickup?.at ? Math.min(now, Math.max(call.created, pickup.at)) : (call.answered ?? now)
    }
    return
  }

  call.ended = ended || Date.now()
  if (duration !== undefined && !definiteFailure) call.duration = duration
  else if (call.duration === undefined && pickup?.at && providerEnd && providerEnd >= pickup.at)
    call.duration = Math.round((providerEnd - pickup.at) / 1000)
  if (failed && !recipient.length) {
    call.state = 'failed'
    call.detail = 'The voice assistant could not start.'
    call.cause = 'assistant'
  } else if (voicemail) call.state = 'voicemail'
  else if (!stored.pickedUp && hangup?.cause === 'user_busy') call.state = 'busy'
  else if (!stored.pickedUp && hangup?.cause === 'call_rejected') call.state = 'declined'
  else if (!stored.pickedUp && hangup && ['no_answer', 'timeout'].includes(hangup.cause))
    call.state = 'missed'
  else if (
    !stored.pickedUp &&
    hangup &&
    ['unallocated_number', 'invalid_number_format'].includes(hangup.cause)
  ) {
    call.state = 'failed'
    call.detail = 'Check the destination number.'
    call.cause = 'number'
  } else if (answered || call.state === 'finished') call.state = 'finished'
  else if (stored.hangup) call.state = 'canceled'
  else if (hangup) {
    if (['no_answer', 'timeout', 'originator_cancel', 'normal_clearing', ''].includes(hangup.cause))
      call.state = 'missed'
    else {
      call.state = 'failed'
      call.detail = 'Could not connect the call.'
      call.cause = safePhoneText(hangup.cause, 80)
    }
  } else if (activeCall(call.state)) call.state = 'unknown'
  if (stored.hangup && call.state !== 'failed')
    call.detail =
      stored.stopReason === 'limit'
        ? 'The 30-minute safety stop ended the call.'
        : stored.stopReason === 'interrupted'
          ? 'The assistant stopped, so HQ ended the call.'
          : 'You ended the call.'
  if (!stored.pickedUp && ['busy', 'declined', 'failed', 'missed'].includes(call.state) && call.duration)
    call.duration = 0
  call.unconfirmed = false
  stored.asked = undefined
  call.question = undefined
}

async function readConversation(api: samplehost, stored: StoredCall) {
  stored.conversation ??= await api.conversation(stored.control!)
  if (!stored.conversation) return
  const messages = await api.messages(stored.conversation)
  reconcileGuidance(stored, messages)
  const { lines, pending, open } = phoneTranscript(messages, stored)
  if (digest(lines) !== digest(stored.call.transcript)) stored.changedAt = Date.now()
  if (lines.some((l) => l.speaker !== 'You')) stored.call.transcript = lines
  stored.call.unanswered = open.length ? open : undefined
  stored.asked = pending
  stored.call.question = pending && { id: pending.id, question: pending.question, choices: pending.choices }
}

export async function checkCall(api: samplehost, stored: StoredCall) {
  const { call, control, leg } = stored
  if (!control) return
  const [status, events, conversation] = await Promise.allSettled([
    api.status(control),
    leg ? api.events(leg) : Promise.resolve([]),
    readConversation(api, stored),
  ])
  const info = status.status === 'fulfilled' ? status.value : undefined
  if (
    status.status === 'rejected' &&
    status.reason instanceof PhoneDenied &&
    (status.reason.ended || (stored.stopAccepted && status.reason.status === 404))
  )
    call.ended ??= Date.now()
  if (
    (info?.call_control_id && info.call_control_id !== control) ||
    (leg && info?.call_leg_id && info.call_leg_id !== leg)
  )
    throw Error('The phone service returned a different call.')
  if (conversation.status === 'rejected') {
    stored.asked = undefined
    call.question = undefined
  }
  outcome(stored, info, events.status === 'fulfilled' ? events.value : [])
  call.updated = Date.now()
  if (!activeCall(call.state)) {
    if (stored.conversation && !call.summary)
      call.summary = (await api.summary(stored.conversation).catch(() => '')) || undefined
    // The final batch of speech can arrive after the hangup and insight.
    stored.settledAt ??= Date.now()
    call.late = Date.now() - stored.settledAt < (!call.summary || call.state === 'unknown' ? 60000 : 10000)
  } else if (info?.is_alive !== true) {
    call.unconfirmed = true
    stored.asked = undefined
    call.question = undefined
    return 'Call status is unavailable. Check the provider or use End call. This Mac won’t redial.'
  } else {
    call.unconfirmed = false
    if (stored.stopAccepted && !awaitingStop(stored)) {
      stored.stopAccepted = false
      call.detail = 'The call is still connected. Try End call again.'
    }
  }
  if (conversation.status === 'rejected') return 'The transcript is unavailable. Try refreshing the call.'
}

function guidanceMessages(message: string, q?: Question) {
  const messages: Row[] = q
    ? q.tools.map((id) => ({
        role: 'tool',
        tool_call_id: id,
        content: JSON.stringify({ answer: message, tool_call_id: id }),
      }))
    : []
  messages.push({
    role: 'system',
    content: q ? answerPrefix + ' “' + q.question + '” — ' + message : ownerPrefix + message,
  })
  return messages
}

function confirmGuidance(current: StoredCall, command: string, message: string, at = Date.now()) {
  if (current.guidance?.command !== command) return
  const q = current.guidance.question
  current.guidance = undefined
  if (q) {
    ;(current.answered ??= []).push(questionKey(q))
    if (current.asked?.id === q.id) {
      current.asked = undefined
      current.call.question = undefined
    }
  }
  const line: PhoneLine = { speaker: 'You', text: message, at, ...(q ? { question: q.question } : {}) }
  current.notes = [...(current.notes || []), line]
  current.call.transcript.push(line)
  current.call.updated = Date.now()
}

// A lost response can still appear in the linked transcript after restart.
// Require a matching tool or command and the exact locally approved payload.
function reconcileGuidance(stored: StoredCall, rows: Row[]) {
  const pending = stored.guidance
  if (!pending) return
  const { command, question } = pending
  for (const row of rows) {
    if (row.command_id && row.command_id !== command) continue
    const text = string(row.text || row.content)
    let message: unknown
    if (question && row.role === 'tool') {
      try {
        const data = record(JSON.parse(text))
        const tool = string(data.tool_call_id)
        if (!question.tools.includes(tool) || (row.tool_call_id && row.tool_call_id !== tool)) continue
        message = data.answer
      } catch {
        continue
      }
    } else if (
      !question &&
      row.role === 'system' &&
      row.command_id === command &&
      text.startsWith(ownerPrefix)
    ) {
      message = text.slice(ownerPrefix.length)
    }
    if (phoneText(message, 600) && digest(guidanceMessages(message, question)) === pending.fingerprint)
      return confirmGuidance(stored, command, message, date(row.sent_at) ?? date(row.created_at))
  }
}

export function guideCall(
  stored: StoredCall,
  text: string,
  question?: string,
  previous?: StoredCall['guidance'],
) {
  if (!phoneText(text, 600) || !text.trim()) throw Error('Enter a short message without keys or passwords.')
  const message = text.trim()
  // The preflight refresh can recover a previously missing receipt. Treat
  // only that exact retry as complete, even if the leg has since ended.
  if (
    previous &&
    !stored.guidance &&
    previous.question?.id === question &&
    digest(guidanceMessages(message, previous.question)) === previous.fingerprint
  )
    return
  if (!stored.control || stored.call.state !== 'talking' || stored.call.unconfirmed)
    throw Error('Wait for the call to connect.')
  const q = question ? stored.asked : undefined
  if (question && question !== q?.id) throw Error('This question changed or has already been answered.')
  const messages = guidanceMessages(message, q)
  // An explicit retry may reuse the command only for the exact same payload.
  const fingerprint = digest(messages)
  const command = stored.guidance?.fingerprint === fingerprint ? stored.guidance.command : randomUUID()
  stored.guidance = { fingerprint, command, question: q }
  return {
    messages,
    command,
    confirm: (current: StoredCall) => confirmGuidance(current, command, message),
  }
}
