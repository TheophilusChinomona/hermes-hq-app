import type { Head } from '../hq/heads/head'
import type { LinkedBot, LinkedTarget } from './linkedBots'

/** A linked Bot's own details, read from the gateway it lives on. Never saved in this window. */
export type LinkedInfo = {
  name: string
  description: string
  emoji: string
  model: string
  provider: string
  openClaw: boolean
  /** Whether each part can be changed from here. */
  writable: boolean
  /** On OpenClaw the drawing is private to this Mac, so it needs no management access unless a shared photo covers it. */
  drawing: boolean
  models: boolean
  instructions: boolean
  face: NonNullable<LinkedBot['face']>
  usesDefaultFace: boolean
  /** The version of the drawing the editor opens. */
  headRevision: number
  /** The picture in front of the drawing. It stays on its gateway. */
  photo: boolean
  avatar?: string
}
export type LinkedModels = {
  provider: string
  model: string
  providers: { slug: string; name: string; models: string[] }[]
}
type Edit = { name: string; description: string; emoji: string }
export type LinkedProfileRequest = LinkedTarget &
  (
    | { action: 'read' | 'models' | 'instructions' }
    | { action: 'save'; opened: Edit; changes: Partial<Edit> }
    | { action: 'face'; head: Head | null; color?: string; headRevision: number; avatar?: string }
    | {
        action: 'model'
        opened: { provider: string; model: string }
        provider: string
        model: string
        confirm?: boolean
      }
    | { action: 'saveInstructions'; original: string; text: string }
  )
export type LinkedProfileResult = {
  info?: LinkedInfo
  models?: LinkedModels
  instructions?: string
  /** Nothing was saved yet. Send the same change with `confirm`. */
  warning?: string
}
export const readsLinkedProfile = (action: unknown) =>
  action === 'read' || action === 'models' || action === 'instructions'
