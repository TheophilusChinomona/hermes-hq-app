import {folderKey} from './folderPreferences'
import type { Preferences } from '../store'
import { keyFor, record } from './identity'
import { sessionOrderKey } from './sessionVisibility'
import type { QuickStep } from './quickActions'
import { renameLiveChoices } from './liveChoices'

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
  // A project without a folder is scoped to its Bot, as is a chat's place in a list.
  const scoped = (k: string) => {
    for (const join of [(id: string) => 'id:' + id + '/', (id: string) => sessionOrderKey(id, '')])
      if (k.startsWith(join(before))) return join(after) + k.slice(join(before).length)
    return k
  }
  const projects = <T>(source: Record<string, T>, transform = scoped) => {
    const moved = Object.entries(source).filter(([k]) => transform(k) !== k)
    const kept = Object.entries(source).filter(([k]) => transform(k) === k)
    return Object.fromEntries([...kept, ...moved.map(([k, v]) => [transform(k), v] as const)]) as Record<string, T>
  }
  // [project, Bot, chat]
  const completed = (k: string) => {
    try {
      const value = JSON.parse(k)
      if (Array.isArray(value) && value.length === 3 && value[1] === before)
        return JSON.stringify([scoped(String(value[0])), after, value[2]])
    } catch {
      /* Keep an unknown key. */
    }
    return k
  }
  const sessionPrefs = { ...p.sessionPrefs }
  for (const field of ['chatOrder', 'projectOrder', 'favoriteProjects', 'archivedProjects', 'codingProjects']) {
    const value = sessionPrefs[field]
    if (Array.isArray(value))
      sessionPrefs[field] = [...new Set(value.map((v) => (typeof v === 'string' ? scoped(v) : v)))] as string[]
  }
  for (const field of ['projectBots', 'codingProjects', 'projectPinsLocal', 'projectPins', 'projectSorts', 'projectKeep',
    'projectAutoDone', 'projectNotify', 'projectNewChat', 'projectLooks', 'projectBranchRows']) {
    const value = sessionPrefs[field]
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    sessionPrefs[field] = Object.fromEntries(Object.entries(projects(value)).map(([k, v]) => [k,
      field === 'projectBots' && v === before ? after
        : field === 'projectPins' && Array.isArray(v) ? v.map((id) => (typeof id === 'string' ? scoped(id) : id)) : v]))
  }
  for (const field of ['botChatShortcuts', 'botThreads']) {
    const value = sessionPrefs[field]
    if (Array.isArray(value))
      sessionPrefs[field] = (value as unknown[]).map((v) =>
        record(v).profile === before ? { ...record(v), profile: after } : v) as Record<string, unknown>[]
  }
  const colorScope = gatewayId ?? 'local'
  const colors = sessionPrefs.colors
  if (colors && typeof colors === 'object' && !Array.isArray(colors)) {
    const renameColor = (k: string) => {
      for (const engine of ['claw', 'hermes'] as const) {
        const prefix = engine + ':' + colorScope + ':' + before + ':'
        if (k.startsWith(prefix)) return engine + ':' + colorScope + ':' + after + ':' + k.slice(prefix.length)
      }
      return k
    }
    sessionPrefs.colors = rename(colors, renameColor)
  }
  const step = <T extends QuickStep>(s: T): T => (s.bot === before ? { ...s, bot: after } : s)
  return {
    last: key(p.last),
    ...(p.mainBots?.[gatewayId ?? 'local'] === before
      ? { mainBots: { ...p.mainBots, [gatewayId ?? 'local']: after } } : {}),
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
    ...(p.liveTalk ? { liveTalk: renameLiveChoices(p.liveTalk, before, after) } : {}),
    ...(p.talkEngine ? { talkEngine: projects(p.talkEngine, key) } : {}),
    favorites: rename(p.favorites),
    replyLinks: rename(p.replyLinks, identity),
    sessionPrefs,
    ...(p.projectMembership ? { projectMembership: Object.fromEntries(
      Object.entries(projects(p.projectMembership, identity)).map(([k, v]) => [k, scoped(v)])) } : {}),
    ...(p.projectRoots ? { projectRoots: Object.fromEntries(
      Object.entries(projects(p.projectRoots)).map(([k, v]) => [k, scoped(v)])) } : {}),
    ...(p.projectDone ? { projectDone: projects(p.projectDone, completed) } : {}),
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
  const index = 'hq.session-index.'
  return () => {
    // Names, pins and unread marks for this Bot's chats. The target handle has no Bot.
    const marks = storage.getItem(index + before)
    if (marks !== null) {
      storage.setItem(index + after, marks)
      storage.removeItem(index + before)
    }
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
