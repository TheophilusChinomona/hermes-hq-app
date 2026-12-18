import type { Attachment } from './types'

export type SharedFile = { key: string; name: string; bytes: number }
export type SharedItems = { ticket: string; message: string; files: SharedFile[] }
export type ShareInput =
  | { action: 'peek' }
  | { action: 'move'; ticket: string; gateway: string; message: string; keys: string[] }
  | { action: 'finish'; ticket: string }
  | { action: 'prepare'; ticket: string; keys: string[] }
export type ShareOps = {
  macShare: [ShareInput, { items?: SharedItems; files?: Attachment[] }]
}
