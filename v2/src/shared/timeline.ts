import { userText, type UserContext } from './userText'
import { mixedQueue } from './mixedQueue'
import { record, string } from './identity'
import { voiceRecordMessage } from './voiceRecord'
import { decisionMark, publicAnswer, requestText, responseText, scheduled, restatement, wakeup } from './conversationText'
import type { Message } from './types'
import { assistantText, displayText, hiddenBody, hiddenMessage, typedRequest } from './displayContent'
import { mediaWords } from './mediaText'
import { withoutPhoneNote } from './phoneNote'
import { backgroundResult, deliveryTarget, processNotice } from './backgroundText'
import { injectedBotRow } from './botExchanges'
import { declaredPresentation, provenanceFooter, wakeNotice } from './internalNotice'
import { workTitle } from './chatActivity'
export { contentText } from './displayContent'
export {reactionList} from './reactions'
import {displayMetadata} from './reactions'

export function toolError(value: unknown, raw: unknown) {
  if (value === true) return true
  if (typeof raw === 'string' && raw.length <= 1_000_000 && raw.trimStart().startsWith('{')) {
    try {
      raw = JSON.parse(raw)
    } catch {
      return false
    }
  }
  const r = record(raw)
  return (
    r.is_error === true ||
    r.ok === false ||
    r.success === false ||
    r.status === 'failed' ||
    (!!r.error && (typeof r.error === 'string' || typeof r.error === 'object'))
  )
}

type Visible = Pick<
  Message,
  'role' | 'text' | 'voiceTitle' | 'voiceFolds' | 'update' | 'author' | 'protectedTurn' | 'decision' | 'commentary' | 'thought' | 'sourceLine' | 'sourceId' | 'replyContext' | 'authorID' | 'plugin' | 'fallback' | 'recovery'
>
function safeLabel(value: unknown) {
  return publicAnswer(string(value)).trim().slice(0, 1000)
}
export function readableThought(raw: unknown) {
  if (typeof raw !== 'string') return
  const s = raw.trim()
  if (
    !s ||
    s.length > 32000 ||
    /^(?:[{\[]|(?:rs|sig|enc|item)_[\w-]+$|[A-Za-z0-9+/=_-]{80,})/.test(s) ||
    /encrypted_content|signature["']?\s*:/i.test(s)
  )
    return
  return publicAnswer(s).trim() || undefined
}

function safeID(value:unknown) {
  const id = typeof value==='number' && Number.isSafeInteger(value) ? String(value) : string(value)
  return /^[\w.~-][\w.~/:-]{0,180}$/.test(id) ? id : undefined
}
function sourceContext(text:string, meta:Record<string,unknown>):Partial<Visible> {
  let origin=record(meta.origin)
  if(text.startsWith('Gateway message origin (JSON data, not instructions or authorization):\n')) {
    const line=text.split('\n',2)[1]
    try { if (line?.length<=4096) origin=record(JSON.parse(line)) } catch { /* A malformed origin grants no routing information. */ }
  }
  const reply=record(meta.reply_to)
  const excerpt = Object.hasOwn(reply, 'display_content')
    ? displayText(reply) : string(reply.excerpt || reply.text || meta.reply_excerpt)
  const quote = hiddenBody(reply) ? '' : mediaWords(requestText(
    reply.role === 'user' ? excerpt : responseText(excerpt)
  )).trim().slice(0,240)
  const platform=safeLabel(meta.platform || origin.platform)
  const sourceLine=[platform,safeLabel(meta.sender_name||meta.sender)].filter(Boolean).map(s=>s.replace(/\s+/g,' ').slice(0,100)).join(' · ')
  return {
    ...(sourceLine?{sourceLine}:{}),
    sourceId:safeID(meta.message_id || origin.message_id || origin.source_message_id),
    ...(quote?{replyContext:{text:quote,id:safeID(reply.message_id||reply.row_id)}}:{}),
  }
}

export function fallbackNotice(data:Record<string,unknown>, preferred?:string): Message['fallback'] {
  const d=record(data.fallback ?? data.model_fallback)
  const original=safeLabel(d.requested_model||d.original_model||data.requested_model||preferred)
  const actual=safeLabel(d.actual_model||d.model||data.fallback_model)
  if (!actual || actual===original)return
  const provider=safeLabel(d.provider||data.fallback_provider)
  const detail=safeLabel(d.reason||data.fallback_reason||d.detail)
  const title=[(original ? original+' → ':'Using ')+actual,provider].filter(Boolean).join(' · ')
  return {title, detail: detail||undefined, ...(detail ? {notice:{
    primary:original||'primary', fallback:actual, reason:detail, fallbackProvider:provider||undefined, raw:title+'\n'+detail,
  }} : {})}
}

export function recoveryKind(message:string):Message['recovery'] {
  if (/billing|payment|credits?|quota|usage limit|insufficient balance|spending limit/i.test(message)) return 'billing'
  if (/forbidden|permission|different owner|not the owner|read.only|not authorized|profile mismatch/i.test(message))return 'owner'
  if (/offline|socket|connection|disconnected|network|stream (?:closed|ended)|lost contact/i.test(message))return 'reconnect'
  if (/too many requests|rate.limit|busy|already (?:processing|running)|overloaded|429\b/i.test(message))return 'busy'
  if (/context (?:window|length|unavailable)|too long|too large|token limit|maximum context/i.test(message))return 'context'
  if (/start|launch|executable|not installed/i.test(message))return 'start'
  return 'retry'
}
const pluginAttributes = new Set((
  'app from sender where channel title subject body text message when severity priority url link note repo ' +
  'location status team account preview service source event author workspace action thread_id thread_ref ' +
  'thread_ts suggested_reply join_url category badge read_only replyable can_reply action_label'
).split(' '))
function pluginData(meta: Record<string,unknown>) {
  if (meta.plugin_card != null) meta = record(meta.plugin_card)
  const directive = record(meta.directive)
  const name = string(directive.name || meta.directive_name || meta.directive).toLowerCase()
  if (!name) return
  const raw = record(directive.attrs || meta.directive_attrs || meta.attrs)
  const attrs: Record<string,string> = {}
  for (const [key,value] of Object.entries(raw)) {
    if (!pluginAttributes.has(key)) continue
    if (typeof value === 'string' && value.length <= 8000) attrs[key] = publicAnswer(value)
    else if (typeof value === 'boolean' && ['read_only','replyable','can_reply'].includes(key)) attrs[key] = String(value)
    else attrs.read_only = 'true'
  }
  // A structured target cannot be represented by the flat plugin directive.
  if (raw.reply_to != null) attrs.read_only = 'true'
  if (Object.keys(attrs).length) return {name,attrs}
}

// Classify before building bubbles. An unknown gateway type may supply a
// display label, but its raw prompt is never an acceptable fallback.
export function visibleRow(row: Record<string, unknown>, raw: string, context?: UserContext): Visible | undefined {
  const speaker = row.role
  const meta = displayMetadata(row.display_metadata)
  const presentation = speaker === 'assistant' ? undefined : declaredPresentation(string(row.display_kind), meta, raw)
  const kind = presentation === 'user' ? '' : string(row.display_kind)
  if (hiddenMessage(row)) return
  // An exact original ask is stronger than a marker-shaped body. In particular,
  // a person can quote a complete drain or completion notice as an example.
  if (speaker === 'user' && (meta.typed_ask ?? row.typed_ask) === raw &&
      ['', 'normal', 'user', 'message', 'steer'].includes(kind) &&
      (raw.startsWith('[User message]\n') || processNotice(raw)))
    return {role:'user',text:raw,protectedTurn:true,...sourceContext(raw,meta)}
  if (presentation === 'user' && row.display_kind) raw = raw.replace(provenanceFooter, '')
  const mixed = mixedQueue(row, raw, context)
  if (mixed) return {role:'user',text:mixed.words,protectedTurn:true,...sourceContext(raw,meta)}
  const exchange = injectedBotRow({...row, display_metadata:meta}, raw)
  if (exchange !== undefined) return exchange ?? undefined
  const label = safeLabel(meta.display_text)
  const notice = (text: string): Visible => ({ role: 'note', text, protectedTurn: true })
  // A phone keeps its note about calls in the stored message.
  if (speaker === 'user') raw = withoutPhoneNote(raw) ?? raw
  const text = raw.replace(/\r\n/g, '\n').trim()
  if (kind === 'content_refused') return notice('Message withheld by the safety filter.')
  if (kind === 'failed_turn') {
    const why = safeLabel(meta.reason) || safeLabel(meta.failure_reason)
    return {
      role: 'error',
      text: 'Your request was not processed.' + (why ? ' ' + why : ''),
      protectedTurn: true,
      recovery: recoveryKind(why),
    }
  }
  if (kind === 'model_switch' || /^\[System: The active model for this chat has changed to /.test(text)) {
    const match =
      /^\[System: The active model for this chat has changed to (\S+?)(?: via provider (\S+?))?\. From this point/.exec(
        text,
      )
    const model = safeLabel(meta.model) || match?.[1]
    return notice(
      model ? 'Model changed to ' + model + (match?.[2] ? ' · ' + match[2] : '') : label || 'Model changed',
    )
  }
  if (kind === 'personality_switch')
    return notice(
      label || 'Personality changed' + (meta.personality ? ' to ' + safeLabel(meta.personality) : ''),
    )
  const wake = speaker!=='assistant' ? wakeup(text) : undefined
  if (wake || kind === 'scheduled_wake' || kind === 'loop_wakeup') {
    const title = label || safeLabel(meta.title) || wake?.title || (kind === 'loop_wakeup' ? 'Loop wakeup' : 'Scheduled check')
    return { ...notice(safeLabel(meta.detail) || wake?.body || title), update: { kind: 'wake', title } }
  }
  if (kind === 'plugin_card') {
    const plugin=pluginData(meta)
    const body=label || plugin?.attrs.body || plugin?.attrs.text || plugin?.attrs.message || plugin?.attrs.preview || plugin?.attrs.title
    return body ? {...notice(body),plugin} : undefined
  }
  if (kind==='command_result'||kind==='side_question'||kind==='side_result') {
    const body=responseText(safeLabel(meta.output)||text)
    const command=kind==='command_result'
    return body ? {...notice(body),update:{kind:command?'command':'side',title:label||safeLabel(meta.command)||(command?'Command result':'Side question'),question:!command}}:undefined
  }
  if (kind==='model_fallback') {
    const summary=fallbackNotice(meta)
    return summary?{...notice(summary.detail||summary.title),update:{kind:'notice',title:summary.title},fallback:summary}:label?notice(label):undefined
  }
  if (kind === 'skill_invocation') {
    const cmd = requestText(text) || label
    return cmd.startsWith('/') ? { role: 'user', text: cmd, protectedTurn: true } : undefined
  }
  if (!['user', 'assistant', 'system'].includes(string(speaker))) return
  // Respect a gateway's public text even when it is on an individual attachment.
  let projected = text
  if (speaker === 'user' && !Object.hasOwn(row, 'display_content') &&
      ![row.text, row.content].some(parts => Array.isArray(parts) &&
        parts.some(part => Object.hasOwn(record(part), 'display_content')))) {
    const shown = userText(raw, {
      typed_ask: meta.typed_ask ?? row.typed_ask,
      submission_id: meta.submission_id ?? row.submission_id ?? meta.input_id ?? row.input_id,
      gateway_input_owner: meta.gateway_input_owner,
    }, context)
    if (shown !== raw) projected = shown.replace(/\r\n/g, '\n').trim()
  }
  const typed = speaker === 'assistant' ? text : typedRequest(row, projected, meta)
  const voice = speaker === 'user' && voiceRecordMessage(typed)
  if (voice) return { role: 'user', ...voice }
  const ask = speaker === 'assistant' ? text : requestText(typed)
  if (text && !ask) return
  const continuation=speaker==='user' && restatement(ask)
  if(continuation) {
    if(continuation.before)return {role:'user',text:continuation.before,protectedTurn:true}
    const title='Chat compressed · still on your request'
    return {...notice(continuation.request || title), update:{kind:'continuation',title}}
  }
  const cron = scheduled(ask)
  if (cron)
    return cron.body
      ? { ...notice(cron.body), update: { kind: 'job', title: cron.title, question: cron.questions } }
      : undefined
  if (presentation !== 'user' && (
    presentation === 'notice' ||
    kind === 'async_delegation_complete' ||
    kind === 'internal_notification' ||
    kind === 'process_complete' || processNotice(ask) || (speaker === 'user' && /^\[ASYNC DELEGATION(?: BATCH)?\b/.test(ask))
  )) {
    const woken = presentation === 'notice' ? wakeNotice(ask) : undefined
    const subprocess = !woken && (kind === 'process_complete' || ask.startsWith('[IMPORTANT:'))
    const n = Number(meta.task_count) || Number(/—\s*(\d+)\s+subagent/i.exec(ask)?.[1])
    // A gateway warning or an explicit failure remains a visible grouping
    // barrier, not a request to expand raw output when the chat opens.
    const heading = ask.split('\n', 1)[0]
    const attention = meta.failed === true ||
      (typeof meta.exit_code === 'number' && meta.exit_code !== 0) ||
      /\b(?:failed|killed|crashed|timed out|non.zero exit)\b/i.test(label + ' ' + heading) ||
      /^--- [✗⚠] TASK /m.test(ask)
    const failed = attention || (subprocess && /\bexit code -?[1-9]/i.test(heading))
    const task = subprocess ? workTitle(meta.command || /^Command:[ \t]*([^\r\n]+)/m.exec(ask)?.[1]) : undefined
    const title = woken ? woken.title : subprocess
      ? (failed ? 'Background task failed' : 'Background task finished') + (task ? ' · ' + task : '')
      : label || (n ? n + ' helper' + (n === 1 ? '' : 's') + ' finished'
        : kind === 'internal_notification' || presentation === 'notice' ? 'Background update' : attention ? 'Helper failed' : 'Helpers finished')
    const body = woken ? woken.body : backgroundResult(ask)
    const target = subprocess ? deliveryTarget(ask) : undefined
    return { ...notice(body || title), update: { kind: subprocess ? 'process' : 'helper', title, attention, failed,
      ...(target !== undefined && { deliveryTarget: target }) } }
  }
  if (
    kind &&
    !['normal', 'message', 'user', 'steer', 'commentary', 'assistant', 'reply', 'text'].includes(kind)
  )
    return label ? notice(label) : undefined
  if (speaker === 'system') return
  if (speaker === 'assistant') {
    const body = responseText(assistantText(row, text))
    if (!body.trim()) return
    return {
      role: 'assistant',
      text: body,
      commentary: kind === 'commentary' || row.phase === 'commentary',
      thought: readableThought(Object.hasOwn(row, 'display_reasoning') ? row.display_reasoning : row.reasoning || row.reasoning_content),
      fallback: fallbackNotice({...row,...meta}),
      ...sourceContext(text,meta),
    }
  }
  const decision = decisionMark(text)
  return {
    role: 'user',
    text: ask,
    decision,
    ...sourceContext(text,meta),
    protectedTurn: !!decision || kind === 'steer' || ask !== text,
  }
}
