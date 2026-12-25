import { createContext, useContext } from 'react'
import type { LinkedFile, LinkedRequest, LinkedRow, LinkedView } from '../shared/linkedBots'
import type { Message } from '../shared/types'

type OmitOps<T> = T extends { action: 'send' | 'close' | 'open' }
  ? never
  : Omit<T, 'token' | 'scope' | 'owner'>
export type LinkedAction = OmitOps<LinkedRequest>
export type LinkedAct = (request: LinkedAction, transfer?: string) => Promise<LinkedView | undefined>

// Everything a message in a linked chat may do. Each part reaches the Bot's own
// gateway or this window's draft, never the chat that is open behind the dialog.
export type LinkedReading = {
  name: string
  /** Reads one file or one step without waiting for a send. */
  look: (
    request: Extract<LinkedAction, { action: 'viewFile' | 'output' | 'models' | 'commands' }>,
    transfer?: string,
  ) => Promise<NonNullable<LinkedView['read']>>
  /** Answers a card. A failure comes back to the card that asked. */
  answer: (request: Extract<LinkedAction, { action: 'card' | 'checkout' }>) => Promise<LinkedView | undefined>
  open: (file: LinkedFile) => void
  save: (file: LinkedFile) => void
  insert: (text: string) => void
  /** Answers a message, or the part of it that is selected. */
  reply: (row: LinkedRow, selection?: string) => void
  /** Sends a suggestion under a result, or adds it to a message that is already started. */
  suggest: (text: string) => void
  find: (text: string) => void
  side?: (text: string) => void
  read: (row: LinkedRow) => void
  /** Adds the reader's tapback, or takes it away. */
  react?: (row: string, emoji: string | null) => void
  playing?: string
  pictures: Map<string, string>
  /** An action is running, so another one cannot start. */
  busy: boolean
  /** The chat accepts text. */
  writable: boolean
  /** The Bot is working, or messages are waiting. */
  waiting: boolean
  canQueue: boolean
}
export const LinkedReadingContext = createContext<LinkedReading | undefined>(undefined)
export function useLinkedReading() {
  const reading = useContext(LinkedReadingContext)
  if (!reading) throw Error('A linked message needs its chat.')
  return reading
}

// A link in a reply names a place on the Bot's gateway. It opens only when that
// very file came with the message.
export function linkedFile(files: LinkedFile[] | undefined, path: string) {
  const name = path.split(/[\\/]/).at(-1)
  const found = files?.filter((file) => file.available && file.name === name)
  return name && found?.length === 1 ? found[0] : undefined
}

/** The public parts of a message, in the form the share and export helpers take. */
export const linkedMessage = (row: LinkedRow) =>
  ({
    id: row.id ?? '',
    role: row.role,
    text: row.text,
    time: row.time ?? 0,
    ...(row.isVoiceMemo && { isVoiceMemo: true }),
    ...(row.files && {
      files: row.files.map((file) => ({ id: file.id, name: file.name, path: '', mime: '', bytes: 0 })),
    }),
  }) as Message
