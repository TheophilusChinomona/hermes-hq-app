import type { GatewaySection } from './gateways'
import { parseHead } from '../hq/heads/head'
import { normalizedColor, record } from './identity'
import { shapes, type Face } from './types'

type Drawing = Pick<Face, 'shape' | 'color' | 'head' | 'image'>

/** A Bot’s photo as another gateway’s window on this Mac may show it: a small
 * inline picture, never an address to load. */
export function linkedPhoto(value: unknown) {
  return typeof value === 'string' && value.length <= 96_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : undefined
}

// Only the drawing and the Bot's own photo may follow a link. Rebuild both at the
// boundary, including the nested head, so no asset reference or extra metadata can travel.
export function linkedFace(value: unknown, profile: string): Drawing {
  const face = record(value)
  const image = linkedPhoto(face.image)
  return {
    shape: shapes.find((shape) => shape === face.shape) ?? 'blob',
    color: normalizedColor(face.color, profile),
    head: parseHead(face.head) ?? undefined,
    ...(image ? { image } : {}),
  }
}

// Each window stores only selected identities and local placement. Never
// persist source roster fields such as activity, attention IDs or source pins.
export type LinkedBot = {
  profile: string
  name: string
  face?: Drawing
  individual: boolean
  order?: number
  pinOrder?: number
}
export type LinkedSource = { id: string; name: string; all: boolean; bots: LinkedBot[] }
export type LinkChange = { id: string; profile?: string; enabled: boolean }
export type LinkedTarget = { id: string; profile: string }
export type LinkedDestination = LinkedTarget & { directory?: boolean; offer?: string; session?: string }
export type LinkedChildren = LinkedTarget & {
  offer: string
  shown: import('./chatPlacement').SidebarChat[]
  more: number
  partial: boolean
}
export type LinkedPlacement = LinkedTarget &
  (
    | { kind: 'pin'; localCount: number; slot?: number }
    | { kind: 'move'; at?: LinkedTarget }
    | { kind: 'unlink'; all: boolean }
  )
export const unconfirmedDelivery = 'Delivery is unconfirmed. Check the original chat before sending again.'

function validProfile(profile: unknown): profile is string {
  return typeof profile === 'string' && !!profile && profile.length <= 512 && !profile.startsWith('room:')
}

export function readLinkedBots(value: unknown): LinkedSource[] {
  if (!Array.isArray(value)) return []
  const sources = new Map<string, LinkedSource>()
  for (const source of value) {
    if (typeof source?.id !== 'string' || typeof source.name !== 'string' || !Array.isArray(source.bots))
      continue
    const bots = new Map<string, LinkedBot>()
    const all = source.all === true
    for (const bot of source.bots.slice(0, 500)) {
      if (!validProfile(bot?.profile) || typeof bot.name !== 'string' || (!all && bot.individual !== true))
        continue
      bots.set(bot.profile, {
        profile: bot.profile,
        name: bot.name,
        individual: bot.individual === true,
        ...(bot.face ? { face: linkedFace(bot.face, bot.profile) } : {}),
        ...(Number.isSafeInteger(bot.order) && bot.order >= 0 ? { order: bot.order } : {}),
        ...(Number.isSafeInteger(bot.pinOrder) && bot.pinOrder >= 0 && bot.pinOrder < 6
          ? { pinOrder: bot.pinOrder }
          : {}),
      })
    }
    if (all || bots.size)
      sources.set(source.id, { id: source.id, name: source.name, all, bots: [...bots.values()] })
  }
  return [...sources.values()]
}

export function linkChoices(source: GatewaySection, saved?: LinkedSource) {
  if (source.state !== 'online') return saved?.bots ?? []
  const profiles = new Set<string>()
  return source.bots.filter(({ profile }) => {
    if (!validProfile(profile) || profiles.has(profile)) return false
    profiles.add(profile)
    return true
  })
}

// A fresh roster is authoritative. A closed or offline window can still be
// opened or unlinked, but it must never silently erase a saved choice.
export function linkedSources(
  saved: LinkedSource[],
  directory: GatewaySection[],
  active: string,
  change?: LinkChange,
): LinkedSource[] {
  const links: LinkedSource[] = []
  for (const source of directory) {
    const { id, name } = source
    if (id === active) continue
    const previous = saved.find((s) => s.id === id)
    const edit = change?.id === id ? change : undefined
    if (!previous && !edit) continue
    const all =
      source.engine === 'openclaw' && (edit && edit.profile === undefined ? edit.enabled : !!previous?.all)
    const prior = new Map(previous?.bots.map((b) => [b.profile, b]))
    const selected = new Set(previous?.bots.filter((b) => b.individual).map((b) => b.profile))
    if (edit?.profile && !all) {
      if (edit.enabled) selected.add(edit.profile)
      else selected.delete(edit.profile)
    }
    const bots: LinkedBot[] = []
    for (const { profile, name, face } of linkChoices(source, previous)) {
      const individual = selected.has(profile)
      if (all || individual)
        bots.push({
          ...prior.get(profile),
          profile,
          name,
          individual,
          ...(face ? { face: linkedFace(face, profile) } : {}),
        })
    }
    if (all || bots.length) links.push({ id, name, all, bots })
  }
  return links
}

export function linkedRows(sources: LinkedSource[], pinned: boolean) {
  const field = pinned ? 'pinOrder' : 'order'
  return sources
    .flatMap((source) =>
      source.bots.filter((bot) => (bot.pinOrder !== undefined) === pinned).map((bot) => ({ source, bot })),
    )
    .sort((a, b) => (a.bot[field] ?? Infinity) - (b.bot[field] ?? Infinity))
}

// A linked pin reserves a position, never a local Bot ID. The other positions
// keep the native order, including the locked primary Bot at the front.
export function linkedPinLayout(pins: ReturnType<typeof linkedRows>, localCount: number) {
  const layout: (number | (typeof pins)[number])[] = Array.from({ length: localCount }, (_, i) => i)
  let first = localCount ? 1 : 0
  for (const row of pins) {
    const index = Math.min(layout.length, Math.max(first, row.bot.pinOrder!))
    layout.splice(index, 0, row)
    first = index + 1
  }
  return layout
}

// Resolve the move against the current sealed membership. A drop can never
// inject a new row or source metadata.
export function placeLinkedBot(sources: LinkedSource[], change: LinkedPlacement): LinkedSource[] {
  const source = sources.find((s) => s.id === change.id)
  const bot = source?.bots.find((b) => b.profile === change.profile)
  const stale = 'This link changed. Reopen the Bot from the list.'
  if (!source || !bot) throw Error(stale)
  if (change.kind === 'unlink') {
    if (source.all !== change.all) throw Error(stale)
    // Unlinking one member of All Bots converts the remaining selection to
    // individual links, as described in the confirmation.
    const bots = source.bots.filter((b) => b !== bot).map((b) => ({ ...b, individual: true }))
    return sources.flatMap((s) => (s !== source ? [s] : bots.length ? [{ ...s, all: false, bots }] : []))
  }
  const ranks = new Map<LinkedBot, number>()
  if (change.kind === 'pin') {
    const { localCount, slot } = change
    if (!Number.isInteger(localCount) || localCount < 0 || localCount > 6) throw Error(stale)
    const layout = linkedPinLayout(linkedRows(sources, true), localCount).filter(
      (row) => typeof row === 'number' || row.bot !== bot,
    )
    if (layout.length >= 6) throw Error('Unpin a Bot before adding another.')
    const index = slot === undefined ? layout.length : slot
    if (!Number.isInteger(index) || index < 0 || index > layout.length) throw Error(stale)
    layout.splice(Math.max(localCount ? 1 : 0, index), 0, { source, bot })
    layout.forEach((row, i) => {
      if (typeof row !== 'number') ranks.set(row.bot, i)
    })
  } else if (change.kind === 'move') {
    const { at } = change
    if (at !== undefined) {
      const rows = linkedRows(sources, false)
      const index = rows.findIndex((row) => row.source.id === at?.id && row.bot.profile === at?.profile)
      if (index < 0) throw Error(stale)
      const next = rows.map((row) => row.bot).filter((b) => b !== bot)
      next.splice(index, 0, bot)
      next.forEach((b, i) => ranks.set(b, i))
    }
  } else throw Error(stale)
  return sources.map((s) => ({
    ...s,
    bots: s.bots.map((b) => {
      const rank = ranks.get(b)
      if (rank === undefined && b !== bot) return b
      if (change.kind === 'pin') return { ...b, pinOrder: rank }
      const { pinOrder: _, ...row } = b
      return rank === undefined ? row : { ...row, order: rank }
    }),
  }))
}

export type LinkedSession = {
  id: string
  title: string
  updated?: number
  pinned?: boolean
  running?: boolean
}
export type LinkedFile = { id: string; name: string; available?: boolean; memo?: boolean }
export type LinkedQueue = { ticket: string; text: string; edit: boolean; steer: boolean; cancel: boolean }
export type LinkedPrompt = {
  ticket: string
  type: 'clarify' | 'secret' | 'sudo'
  title: string
  detail?: string
  minimized?: boolean
  items: { question: string; choices?: string[] | null; multi?: boolean; locked?: boolean }[]
}
export type LinkedRow = {
  cards?: {
    title: string
    overline: string
    body?: string
    details: string[]
    note?: string
    amount?: string
    before?: string
    after?: string
    choices?: string[]
  }[]
  role: 'user' | 'assistant' | 'error'
  text: string
  files?: LinkedFile[]
  isVoiceMemo?: boolean
  joined?: boolean
  streaming?: boolean
}
export type ConversationOwner = { account: string; generation: string; bot: string; session: string }
// Stable across transport reconnects, but never across signed-in identities.
export function linkedDraftKey(owner: Pick<ConversationOwner, 'account' | 'bot' | 'session'>) {
  return 'hq.ownerDraft:' + JSON.stringify([owner.account, 'bot', owner.bot, owner.session])
}
export type LinkedView = {
  owner?: ConversationOwner
  canTranscribe?: boolean
  rows: LinkedRow[]
  face?: Drawing
  scope?: string
  session?: LinkedSession
  sessions?: LinkedSession[]
  more?: boolean
  attachments?: LinkedFile[]
  writable?: boolean
  canQueue?: boolean
  queue?: LinkedQueue[]
  held?: boolean
  prompt?: LinkedPrompt
  canSide?: boolean
  side?: import('./clawSide').SideState
  approval?: { ticket: string; title: string; detail?: string; choices: ('once' | 'deny')[]; card?: import('./approvalCard').ApprovalCard }
  running: boolean
  blocked?: string
  disconnected?: boolean
}
export type LinkedRequest =
  | ({ action: 'open'; token: string } & LinkedDestination)
  | ({ token: string; scope?: string; owner?: ConversationOwner } & (
      | { action: 'stop' | 'read' }
      | { action: 'model'; change: Omit<Extract<import('./modelPreferences').ModelChange, {action:'model'}>, 'profile' | 'sid' | 'generation' | 'revision' | 'confirm'> }
      | { action: 'sessions'; more?: boolean; search?: boolean }
      | { action: 'select'; session?: string; fresh?: boolean }
      | { action: 'pick' }
      | { action: 'memo'; data: ArrayBuffer; wave: number[]; typedTranscript?: string; transcribe?: boolean }
      | { action: 'remove' | 'saveFile'; file: string }
      | { action: 'answer'; ticket: string; value: 'once' | 'deny'; include?: number[] }
      | { action: 'clarify'; ticket: string; answers?: string[]; dismiss?: boolean; explain?: boolean }
      | { action: 'protected'; ticket: string; decline?: boolean }
      | {
          action: 'queue'
          ticket: string
          operation: 'cancel' | 'steer' | 'resume' | 'replace'
          text?: string
        }
      | { action: 'side'; request: import('./clawSide').SideAction }
      | { action: 'send'; queued?: boolean; text: string; memoId?: string }
    ))
  | { action: 'close'; token: string }
