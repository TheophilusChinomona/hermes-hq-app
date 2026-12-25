import type { Thread, DesktopEvent } from './types'
import { string } from './identity'
import { previewSource } from '../hq/bot-preview'
import { hiddenBody } from './displayContent'
import { notificationPreview } from './notificationPreview'
import { requestDetail } from './requestNotice'
import { uiText } from './localization'
import { failureAlert, failureFacts } from './turnFailure'

export const categories = {
  replies: 'New replies',
  groups: 'Group messages',
  approvals: 'Approval requests',
  questions: 'Questions and sign-in',
  errors: 'Errors and interruptions',
  work: 'Completed work',
  billing: 'Credits and usage',
  plugins: 'Plugin alerts',
  computer: 'Computer activity',
  tasks: 'Task reminders',
  inbox: 'Job deliveries',
}
export type Category = keyof typeof categories
export type NotificationPrefs = {
  notifications: boolean
  showBody: boolean
  muted: string[]
  muteUntil: Record<string, number>
  disabledAlerts: Category[]
  approvalActions: boolean
}
export type ClearNotices = {
  profile?: string
  sid?: string
  eventId?: string
  category?: Category
  includeReminders?: boolean
}
// What a click opens when the chat alone would not show what is waiting.
export const noticeTargets = ['browser', 'call', 'update'] as const
export type NoticeTarget = (typeof noticeTargets)[number]
export type Notice = {
  profile: string
  sid?: string
  task?: string
  delivery?: boolean
  mail?: boolean
  title: string
  detail: string
  category?: Category
  eventId?: string
  occurrence?: string
  expires?: number
  test?: boolean
  open?: NoticeTarget
  item?: string
  page?: 'providers'
  /** The stored chat, which groups its alerts. A side chat's live id can change. */
  chat?: string
  /** Its title, for a chat that isn't the Bot's own. */
  place?: string
  /** The chat the person left open in HQ. */
  viewing?: boolean
  /** A chat from Telegram, Discord or another app. */
  outside?: boolean
}
/** Notification Center's order, as on iPhone: what needs an answer, then a failure, then the chat you left. */
export function noticeRelevance(n: Pick<Notice, 'category' | 'viewing'>) {
  switch (n.category) {
    case 'approvals':
    case 'questions':
      return 1
    case 'errors':
      return 0.8
    case 'replies':
      return n.viewing ? 0.9 : 0.6
    case 'work':
      return 0.4
    default:
      return 0.3
  }
}
export function noticeAction(n: Pick<Notice, 'task' | 'mail' | 'delivery' | 'open'>) {
  return n.task ? 'task' : n.mail ? 'mail' : n.delivery ? 'delivery' : n.open ? 'need.' + n.open : undefined
}
export function isMuted(
  p: Pick<NotificationPrefs, 'muted' | 'muteUntil'>,
  profile: string,
  now = Date.now(),
) {
  return p.muted.includes(profile) || (p.muteUntil?.[profile] || 0) > now
}
// A mute quiets finished replies and background work, as on iPhone. It never
// hides something the Bot is waiting for, a turn that failed or a
// task's deadline.
export const unmutable: readonly Category[] = ['approvals', 'questions', 'errors', 'tasks']
export const quietable = (Object.keys(categories) as Category[]).filter((c) => !unmutable.includes(c))
export const alertsOn = (p: NotificationPrefs, profile: string, category: Category) =>
  p.notifications &&
  !p.disabledAlerts?.includes(category) &&
  (unmutable.includes(category) || !isMuted(p, profile))

const computer =
  /^(?:computer|computer_use|desktop|terminal_screen|screen_control|computer_control)(?:[._-]|$)/i
export function computerCall(name: string) {
  return computer.test(name)
}
export function creditKey(key: unknown) {
  return key === 'credits.depleted' || key === 'credits.restored' ? key : undefined
}

// One billing event can be broadcast to several sessions of the same Bot.
// Keep its claim until the last session withdraws it, or the account recovers.
export class CreditClaims {
  private active = new Map<string, { key: string; id: string; sessions: Set<string> }>()
  show(profile: string, sid: string, key: string, id: string) {
    const old = this.active.get(profile)
    if (old?.key === key && old.id === id) {
      old.sessions.add(sid)
      return { fresh: false }
    }
    this.active.set(profile, { key, id, sessions: new Set([sid]) })
    return { fresh: true, withdraw: old?.key }
  }
  clear(profile: string, sid: string, key: string, scope: unknown) {
    const old = this.active.get(profile)
    if (old?.key !== key) return scope !== 'session'
    old.sessions.delete(sid)
    if (scope === 'session' && old.sessions.size) return false
    this.active.delete(profile)
    return true
  }
  forget(profile: string) {
    this.active.delete(profile)
  }
}
export function eventNotice(
  ev: Extract<DesktopEvent, { kind: 'chat' | 'request' }>,
  thread: Thread,
  prefs: NotificationPrefs,
  name: string,
  preview: string,
  now = Date.now(),
): Notice | undefined {
  const { profile, sid } = ev
  const base = () => ({ profile, sid, title: notificationPreview(name, 160) })
  const type = ev.kind === 'chat' ? ev.type : 'request'
  const payload = ev.kind === 'chat' ? ev.payload : {}
  if (
    ['notification.show', 'plugin.card', 'tool.start', 'message.complete'].includes(type) &&
    hiddenBody(payload)
  )
    return
  const id = string(payload.prompt_id ?? payload.request_id ?? payload.key ?? payload.id)
  const run = ev.kind === 'chat' ? ev.run || ev.generation : undefined
  const eventId = JSON.stringify([
    type,
    run,
    ev.kind === 'chat' ? ev.epoch : undefined,
    ev.kind === 'chat' ? ev.seq : undefined,
  ])
  const credit = type === 'notification.show' && creditKey(payload.key)
  if (credit) {
    if (!alertsOn(prefs, profile, 'billing')) return
    return {
      ...base(),
      category: 'billing',
      eventId: credit,
      occurrence: string(payload.id),
      detail:
        credit === 'credits.depleted'
          ? 'Credits depleted. Usage is paused.'
          : 'Credits restored. Usage can resume.',
    }
  }
  if (type === 'process.finished') {
    const process = string(payload.process_id)
    const failed = payload.failed === true
    const category = failed ? 'errors' : 'work'
    if (!process || isMuted(prefs, profile) || !alertsOn(prefs, profile, category)) return
    return {
      ...base(),
      sid: thread.storedId || thread.requested || sid,
      category,
      eventId: 'process:' + process,
      detail: failed ? 'A background process failed.' : 'A background process finished.',
    }
  }
  const request = ev.kind === 'request' ? ev.request : thread.prompts.find((q) => q.id === id)
  if (request && ['approval.request', 'clarify.request', 'request'].includes(type)) {
    const approval = request.type === 'approval'
    const category = approval ? 'approvals' : 'questions'
    if (!alertsOn(prefs, profile, category) || (request.expiresAt && request.expiresAt <= now)) return
    return {
      ...base(),
      category,
      eventId: 'request:' + request.id + ':' + request.generation,
      expires: request.expiresAt,
      detail: prefs.showBody
        ? requestDetail(request)
        : uiText(
            approval
              ? 'Review an approval request'
              : request.type === 'clarify'
                ? 'A question needs your reply'
                : request.type === 'connection'
                  ? 'An app needs to be connected'
                  : request.type === 'device'
                    ? 'A Bot wants to use this Mac'
                    : 'Private input needed',
          ),
    }
  }
  if (type === 'tool.start' && computerCall(string(payload.name || payload.tool_name))) {
    if (!alertsOn(prefs, profile, 'computer')) return
    return {
      ...base(),
      category: 'computer',
      eventId: 'computer:' + String(payload.tool_id || payload.tool_call_id || payload.id || run || eventId),
      expires: now + 90000,
      detail: 'Computer session started',
    }
  }
  let category: Category
  const last = thread.rows.findLast(
    (m) => m.role === 'assistant' || m.role === 'error' || m.update?.kind === 'job',
  )
  if (type === 'plugin.card') category = 'plugins'
  else if (type === 'error' || (type === 'message.complete' && last?.role === 'error'))
    category = last?.recovery === 'billing' ? 'billing' : 'errors'
  else if (type === 'message.complete') category = last?.update?.kind === 'job' ? 'work' : 'replies'
  else if (type === 'notification.show')
    category = /credit|quota|billing|limit/i.test(string(payload.kind || payload.title)) ? 'billing' : 'work'
  else return
  const failed = type === 'error' || (type === 'message.complete' && last?.role === 'error')
  if (
    failed
      ? !prefs.notifications || prefs.disabledAlerts?.includes(category)
      : !alertsOn(prefs, profile, category)
  )
    return
  if (failed && prefs.showBody)
    return {
      ...base(),
      category,
      eventId: category === 'errors' ? JSON.stringify([category, run, last?.id]) : id || eventId,
      detail: failureAlert(
        last?.role === 'error' ? last.text : string(payload.error) || string(payload.message),
        failureFacts(payload),
        now,
      ),
    }
  const detail =
    category === 'replies'
      ? (prefs.showBody && notificationPreview(previewSource(preview))) || 'New reply'
      : category === 'errors'
        ? 'A turn needs attention'
        : category === 'billing'
          ? 'Review usage and credits'
          : category === 'plugins'
            ? 'New plugin update'
            : 'Work update'
  return {
    ...base(),
    category,
    eventId:
      category === 'replies' || category === 'errors'
        ? JSON.stringify([category, run, last?.id])
        : id || eventId,
    detail,
  }
}

export function noticeKey(n: Notice) {
  return JSON.stringify([
    n.profile,
    n.sid ?? '',
    n.category ?? (n.task ? 'tasks' : n.delivery ? 'inbox' : 'replies'),
    n.task || n.eventId || '',
  ])
}
export const fingerprint = (n: Notice) =>
  JSON.stringify([n.title, n.detail, ...(n.occurrence ? [n.occurrence] : [])])

export function cleanMutes(value: unknown, now = Date.now()): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, time]) => Number.isFinite(time) && time > now))
}
export function noticeCategory(n: Notice): Category {
  return n.category ?? (n.task ? 'tasks' : n.delivery ? 'inbox' : 'replies')
}
export function matchesNotice(n: Notice, target: ClearNotices) {
  return (
    (target.profile === undefined || n.profile === target.profile) &&
    (target.sid === undefined || n.sid === target.sid) &&
    (target.eventId === undefined || n.eventId === target.eventId) &&
    (target.category === undefined || noticeCategory(n) === target.category) &&
    (target.includeReminders || (!n.task && !n.delivery && !n.mail))
  )
}
export const narrowQuery = '(max-width:759px)'
export const overlayQuery = '(max-width:1049px)'
type ChatLayout = {
  workspace?: unknown
  modal?: unknown
  gatewayOpen?: unknown
  manage?: unknown
  noChat?: boolean
  prefs?: { compact: boolean }
  sessionPanel?: 'open' | 'collapsed'
  sidebarOpen?: boolean
  browserOpen?: boolean
  reply?: { key: string }
  floatInfo?: boolean
}
// A panel beside a conversation leaves it readable. A drawer or an overlay covers it.
export function chatLayout(
  s: ChatLayout,
  narrow = typeof matchMedia !== 'undefined' && matchMedia(narrowQuery).matches,
  overlay = typeof matchMedia !== 'undefined' && matchMedia(overlayQuery).matches,
) {
  const docked = !narrow && (s.sessionPanel ? s.sessionPanel === 'open' : !s.prefs?.compact)
  const drawer = !docked && !!s.sidebarOpen && !s.workspace
  const covered = overlay && !!(s.browserOpen || s.reply || s.floatInfo)
  const open = !drawer && !s.noChat && !s.workspace && !s.modal && !s.manage && !s.gatewayOpen
  return {
    docked,
    drawer,
    covered,
    open,
    mainVisible: open && !covered,
    replyVisible: open && !!s.reply && !s.browserOpen,
  }
}
export function isForeground(key: string, state: ChatLayout & { key: string }, focused: boolean) {
  if (!focused || (key !== state.key && key !== state.reply?.key)) return false
  const { mainVisible, replyVisible } = chatLayout(state)
  return (mainVisible && key === state.key) || (replyVisible && key === state.reply?.key)
}
export const muteOptions = [
  ['One hour', 1],
  ['Eight hours', 8],
  ['One week', 168],
] as const
export function changeMute(
  p: Pick<NotificationPrefs, 'muted' | 'muteUntil'>,
  profile: string,
  hours?: number | 'forever',
  now = Date.now(),
) {
  const muted = p.muted.filter((id) => id !== profile)
  const muteUntil = cleanMutes(p.muteUntil, now)
  delete muteUntil[profile]
  if (hours === 'forever') muted.push(profile)
  else if (hours)
    Object.defineProperty(muteUntil, profile, { enumerable: true, value: now + hours * 3600000 })
  else if (!isMuted(p, profile, now)) muted.push(profile)
  return { muted, muteUntil }
}
