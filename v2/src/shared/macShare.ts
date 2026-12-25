import type { Attachment } from './types'

export type SharedFile = { key: string; name: string; bytes: number }
export type ShareChat = {
  sid: string
  title: string
  started: number | null
  source: string | null
  /** Only for ordering the list. */
  last?: number
  pinned?: boolean
}
/** No chat: the Bot's own chat, or a new one when `fresh`. */
export type ShareTarget = { profile: string; chat?: ShareChat; fresh?: boolean }
/** What the share sheet hears about a send it asked for. Only these words leave the app. */
export const shareSteps = ['sending', 'sent', 'busy', 'failed', 'expired', 'uncertain'] as const
export type ShareStep = (typeof shareSteps)[number]
export type ShareSendEvent = { kind: 'macShareSend'; ticket: string }
export function sameChat(a: ShareChat, b: ShareChat) {
  return a.sid === b.sid && a.title === b.title && a.started === b.started && a.source === b.source
}
export type SharedItems = { target?: ShareTarget; ticket: string; message: string; files: SharedFile[] }
export type ShareInput =
  | { action: 'peek' }
  | { action: 'move'; ticket: string; gateway: string; message: string; keys: string[] }
  | { action: 'finish'; ticket: string }
  | { action: 'direct'; ticket: string }
  | { action: 'report'; ticket: string; step: ShareStep }
  | { action: 'claim'; ticket: string; target: ShareTarget }
  | { action: 'chats'; ticket: string; profile: string }
  /** Another Bot's chats for the list. Choosing one still asks for that Bot's chats. */
  | { action: 'recent'; ticket: string; profile: string }
  | { action: 'thumbnail'; ticket: string; key: string }
  /** Side chats pinned in this window, for the share sheet's list. */
  | { action: 'pins'; pins: { profile: string; sid: string }[] }
  | { action: 'prepare'; target?: ShareTarget; ticket: string; keys: string[] }
export type ShareOps = {
  macShare: [
    ShareInput,
    { items?: SharedItems; files?: Attachment[]; chats?: ShareChat[]; thumbnail?: string },
  ]
}
