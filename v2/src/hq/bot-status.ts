// The status model (DESIGN §4.11; KIT-07): one pure ranking for every place a bot's state shows (rows, the
// chat header, Bot Info, the voice sheet). The first match wins; the words carry the state and the tone
// only reinforces it. Mute is a notification preference, never a status (C22).

import { uiText } from '../shared/localization'

export type StatusKey = 'link' | 'attention' | 'waking' | 'browser' | 'unreachable' | 'approval' | 'reply' | 'computer' | 'working' | 'idle'
export type StatusTone = 'secondary' | 'orange' | 'tint'
export type StatusSurface = 'row' | 'header' | 'info'
export interface BotState {
  /** The gateway link: anything but online shows first. */
  link?: 'online' | 'offline' | 'reconnecting'
  waking?: boolean
  reachable?: boolean
  /** An approval is waiting; rows may add its one-line summary ("git push origin main"). */
  approval?: { summary?: string } | null
  awaitingReply?: boolean
  usingComputer?: boolean
  /** A standing problem in words (sign-in, quota, no provider, blocked). */
  attention?: string
  /** What the bot's browser is doing; a draft keeps its own line. */
  browserLine?: string
  /** What a running turn is doing. */
  working?: 'thinking' | 'command' | 'writing' | null
  model?: string | null
  effort?: string | null
  /** The row's cleaned preview (bots stream: bot-preview.ts). */
  preview?: string | null
  role?: string | null
  /** Unix ms of the last activity (Info: "Active 5 min ago"). */
  lastActive?: number | null
}
export interface BotStatus { key: StatusKey; text: string; tone: StatusTone; spinner?: boolean; glyph?: 'display'; desaturate?: boolean }

const WORKING: Record<NonNullable<BotState['working']>, string> = { thinking: 'Thinking…', command: 'Running a command…', writing: 'Writing…' }

export function activeAgo(lastActive: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - lastActive) / 60000))
  if (minutes < 1) return 'Active now'
  if (minutes < 60) return uiText('Active %@ min ago').replace('%@', String(minutes))
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return uiText('Active %@ hr ago').replace('%@', String(hours))
  const start = (at: number) => new Date(at).setHours(0, 0, 0, 0)
  const days = Math.round((start(now) - start(lastActive)) / 86_400_000)
  return days <= 1 ? 'Active yesterday' : uiText('Active %@ days ago').replace('%@', String(days))
}

export function botStatus(state: BotState, surface: StatusSurface = 'row', now = Date.now()): BotStatus {
  if (state.link && state.link !== 'online') return { key: 'link', text: state.link === 'offline' ? 'Offline' : 'Reconnecting…', tone: 'secondary' }
  if (state.attention && !state.waking) return { key: 'attention', text: state.attention, tone: 'orange' }
  if (state.waking) return { key: 'waking', text: 'Waking up…', tone: 'secondary', spinner: true }
  if (state.reachable === false) return { key: 'unreachable', text: 'Can’t reach this bot', tone: 'secondary', desaturate: true }
  if (state.approval) {
    const summary = surface === 'row' && state.approval.summary?.trim()
    return { key: 'approval', text: summary ? `Waiting for your approval: ${summary}` : 'Waiting for your approval', tone: 'orange' }
  }
  if (state.awaitingReply) return { key: 'reply', text: 'Waiting for your reply', tone: 'orange' }
  if (state.browserLine) return { key: 'browser', text: state.browserLine, tone: 'tint' }
  if (state.usingComputer) return { key: 'computer', text: 'Using its computer', tone: 'tint', glyph: 'display' }
  if (state.working) return { key: 'working', text: surface === 'header' ? WORKING[state.working] : 'Working…', tone: 'tint' }
  if (surface === 'header') return { key: 'idle', text: [state.model, state.effort].filter(Boolean).join(' · '), tone: 'secondary' }
  if (surface === 'info') return { key: 'idle', text: state.lastActive ? activeAgo(state.lastActive, now) : state.role?.trim() || '', tone: 'secondary' }
  return { key: 'idle', text: state.preview?.trim() || state.role?.trim() || 'No messages yet', tone: 'secondary' }
}

/** The colour token a status's text uses (the -text variants hold 4.5:1 at 15 pt and under; C7). */
export const statusColor = (tone: StatusTone) => tone === 'orange' ? 'var(--ios-orange-text)' : tone === 'tint' ? 'var(--ios-tint-text)' : 'var(--ios-label-2)'

export interface RoomMember { name: string; replying?: boolean; reachable?: boolean }
export interface RoomStatus { text: string; tone: StatusTone }
/** A room's line: who is replying, else its members (or "3 bots" when the names won't fit), and
 *  "2 of 3 available" when some can't be reached. */
export function roomStatus(members: RoomMember[], maxChars = 32): RoomStatus {
  const replying = members.filter(member => member.replying).map(member => member.name)
  if (replying.length === 1) return { text: `${replying[0]} is replying…`, tone: 'tint' }
  if (replying.length === 2) return { text: `${replying[0]} and ${replying[1]} are replying…`, tone: 'tint' }
  if (replying.length > 2) return { text: `${replying[0]}, ${replying[1]} and ${replying.length - 2} more are replying…`, tone: 'tint' }
  const reachable = members.filter(member => member.reachable !== false).length
  if (members.length && reachable < members.length) return { text: `${reachable} of ${members.length} available`, tone: 'orange' }
  const names = members.map(member => member.name).join(', ')
  return { text: !members.length ? 'No bots yet' : names.length > maxChars ? `${members.length} bots` : names, tone: 'secondary' }
}

export interface MuteState { until?: number | null; always?: boolean }
/** Mute on this iPhone: timed mutes expire on their own. */
export function muted(mute: MuteState | null | undefined, now = Date.now()): boolean {
  return Boolean(mute && (mute.always || (mute.until != null && mute.until > now)))
}
/** Bot Info spells mute out; nothing else does (C22). */
export function muteLabel(mute: MuteState | null | undefined, now = Date.now(), format: (at: Date) => string = at => at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })): string | null {
  if (!muted(mute, now)) return null
  return mute!.always ? 'Muted' : `Muted until ${format(new Date(mute!.until!))}`
}
