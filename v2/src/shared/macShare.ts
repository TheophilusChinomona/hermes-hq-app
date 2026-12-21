import type { Attachment } from './types'

export type SharedFile = { key: string; name: string; bytes: number }
export type ShareChat = { sid: string; title: string; started: number | null; source: string | null }
export type ShareTarget = { profile: string; chat?: ShareChat }
export function sameChat(a: ShareChat, b: ShareChat) {
  return a.sid === b.sid && a.title === b.title && a.started === b.started && a.source === b.source
}
export type SharedItems = { target?: ShareTarget; ticket: string; message: string; files: SharedFile[] }
export type ShareInput =
  | { action: 'peek' }
  | { action: 'move'; ticket: string; gateway: string; message: string; keys: string[] }
  | { action: 'finish'; ticket: string }
  | { action: 'claim'; ticket: string; target: ShareTarget }
  | { action: 'chats'; ticket: string; profile: string }
  | { action: 'prepare'; target?: ShareTarget; ticket: string; keys: string[] }
export type ShareOps = {
  macShare: [ShareInput, { items?: SharedItems; files?: Attachment[]; chats?: ShareChat[] }]
}
