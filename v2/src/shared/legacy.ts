import type { Message, Attachment } from './types'
import type { SyncData } from './sync'

export type LegacyRow = {
  id: string
  title: string
  kind: 'chat' | 'draft' | 'group' | 'queued'
  profile?: string
  sid?: string
  count: number
  time: number
  partial?: boolean
  labels?: string[]
}
export type LegacyState = { docs: SyncData; seen: Record<string, number>; unread: string[] }
export type LegacyPreview = {
  id: string
  date: number
  items: LegacyRow[]
  state: LegacyState
  files: number
  skipped: number
  skippedByReason?: Record<string,number>
  unsupportedPreferences?:number
  inventory?: { cachedFiles:number; historyWithoutCopy:number; unavailableProfiles:number; droppedFields:number }
}
export type LegacyRequest =
  | { action: 'status' | 'scan' }
  | { action: 'import' | 'cancel' | 'undo'; review: string }
  | { action: 'read' | 'recover'; archive: string; item: string }
export type LegacyContent = { rows: Message[]; text?: string; links?: string[]; attachments?: Attachment[] }
export type LegacyResult = {
  preview?: LegacyPreview
  archive?: LegacyPreview
  content?: LegacyContent
  notice?: string
  allowUndo?: boolean
}
