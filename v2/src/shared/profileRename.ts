import {folderKey} from './folderPreferences'
import type { Preferences } from '../store'
import { keyFor } from './identity'
import type { QuickStep } from './quickActions'

// Only structured identity fields move. Never rewrite the content of a
// message, a path, an external URL or a user-authored command.
export function renamePreferences(p: Preferences, before: string, after: string, gatewayId?: string, nativeId?: string) {
  const key = (k: string) =>
    k === before ? after : k.startsWith(keyFor(before)) ? after + k.slice(before.length) : k
  const identity = (k: string) => {
    if (!k.startsWith('[')) return k
    try {
      const value = JSON.parse(k)
      if (Array.isArray(value) && value[0] === before) return JSON.stringify([after, ...value.slice(1)])
    } catch {
      /* Older opaque identifiers remain unchanged. */
    }
    return k
  }
  const list = (values: string[]) => [...new Set(values.map(key))]
  const rename = <T>(source: Record<string, T>, transform = key) => {
    const updates = Object.entries(source).map(([k, v]) => [transform(k), v] as const)
    if (new Set(updates.map(([k]) => k)).size !== updates.length)
      throw Error('This handle already has local settings. Choose another handle.')
    return Object.fromEntries(updates) as Record<string, T>
  }
  const step = <T extends QuickStep>(s: T): T => (s.bot === before ? { ...s, bot: after } : s)
  return {
    last: key(p.last),
    appearance: {
      ...rename(p.appearance??{}, name => {
        for(const kind of ['project','files'] as const)if(name===folderKey(kind,before))return folderKey(kind,after)
        return name==='hqn.botMessageColour.{account}.'+before?'hqn.botMessageColour.{account}.'+after:name
      }),
      ...(p.appearance?.['hqn.shortcutDefaultBot']===before?{'hqn.shortcutDefaultBot':after}:{}),
    },
    pinned: list(p.pinned),
    rowOrder: list(p.rowOrder),
    muted: list(p.muted),
    unread: list(p.unread),
    muteUntil: rename(p.muteUntil),
    seen: rename(p.seen),
    readMarks: rename(p.readMarks),
    inboxAlerts: rename(p.inboxAlerts),
    botChats: rename(p.botChats),
    voices: rename(p.voices),
    favorites: rename(p.favorites),
    replyLinks: rename(p.replyLinks, identity),
    hiddenArtifacts: p.hiddenArtifacts.map(identity),
    newChatKey: p.newChatKey && { ...p.newChatKey, profile: key(p.newChatKey.profile),
      ...(p.newChatKey.projectKey?.startsWith('id:'+before+'/') ? {projectKey:'id:'+after+p.newChatKey.projectKey.slice(3+before.length)}:{}),
    },
    openDraft: p.openDraft && { ...p.openDraft, profile: key(p.openDraft.profile) },
    quickBoard: {
      ...p.quickBoard,
      tiles: p.quickBoard.tiles.map((tile) =>
        tile.gatewayId && tile.gatewayId !== gatewayId && tile.gatewayId !== nativeId
          ? tile
          : {
              ...step(tile),
              ...(tile.steps ? { steps: tile.steps.map((s) => step(s)) } : {}),
            },
      ),
    },
  } satisfies Partial<Preferences>
}

export function prepareTextDrafts(storage: Storage, before: string, after: string) {
  const prefix = 'hq.draft:' + keyFor(before)
  const target = 'hq.draft:' + keyFor(after)
  const keys = Object.keys(storage)
  if (keys.some((k) => k.startsWith(target) && storage.getItem(k) !== '""'))
    throw Error('This handle already has a local draft. Choose a different handle.')
  const drafts = keys
    .filter((k) => k.startsWith(prefix))
    .map((k) => ({ key: k, next: target + k.slice(prefix.length), value: storage.getItem(k) }))
  return () => {
    // Never remove the source before every nonempty draft is durable.
    for (const d of drafts) {
      if (d.value === null || d.value === '""') continue
      const prior = storage.getItem(d.next)
      if (prior && prior !== '""' && prior !== d.value) throw Error('A new draft was saved.')
      storage.setItem(d.next, d.value)
    }
    for (const d of drafts) if (storage.getItem(d.key) === d.value) storage.removeItem(d.key)
  }
}
