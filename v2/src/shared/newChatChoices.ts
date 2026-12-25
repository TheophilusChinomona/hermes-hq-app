import { owningFolder } from './projectChats'
import { projectLabel, type SavedProject } from './sessionProjects'
import type { ChatProject, FoundFolder } from './types'

export type NewChatChoice = {
  key: string
  name: string
  label: string
  folder?: boolean
  holders: { profile: string; id: string; name: string }[]
}

// A list with this many projects or fewer shows them all. With more it shows five and a way to the rest.
const showAllUpTo = 6,
  shownWhenMany = 5

/** Every project while there are few. With many, the recent ones first, filled from the list. */
export function shownChoices(all: string[], recent: string[]) {
  if (all.length <= showAllUpTo) return { keys: all, more: false }
  const known = new Set(all)
  return {
    keys: [...new Set([...recent, ...all])].filter((key) => known.has(key)).slice(0, shownWhenMany),
    more: true,
  }
}

/** Saved projects, then the folders nobody saved. A Bot's own folder is offered only as a favorite. */
export function newChatChoices(
  projects: SavedProject[],
  folders: { profile: string; path: string; name: string; own?: boolean }[],
  favorites: string[],
): NewChatChoice[] {
  const saved = projects.map((project) => ({
    key: project.key,
    name: project.name,
    label: projectLabel(project),
    holders: project.holders.map(({ profile, item }) => ({ profile, id: item.id, name: item.name })),
  }))
  const known = new Set(saved.map((item) => item.key))
  const own = new Set(folders.filter((folder) => folder.own).map((folder) => folder.path))
  const found = new Map<string, NewChatChoice>()
  for (const { profile, path, name } of folders) {
    if (known.has(path) || (own.has(path) && !favorites.includes(path))) continue
    const choice = found.get(path) ?? { key: path, name, label: name, folder: true, holders: [] }
    choice.holders.push({ profile, id: folderDraft(path), name: choice.name })
    found.set(path, choice)
  }
  return [
    ...saved,
    ...[...found.values()].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }),
    ),
  ]
}

/** A draft in a folder has no project of its own. This only names the draft on this Mac. */
export const folderDraft = (path: string) => 'folder:' + path

/** Every word has to be in the name or the folder. */
export function matchesChoice(choice: Pick<NewChatChoice, 'key' | 'label'>, query: string) {
  const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  const text = fold(choice.label + '\n' + (choice.key.startsWith('/') ? choice.key : ''))
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word))
}

/** The folder nobody saved that holds `cwd` most closely, as a place to start a chat. A Bot's own folder is none. */
export function folderFor(folders: FoundFolder[], cwd?: string | null): ChatProject | undefined {
  const path = owningFolder(
    cwd || undefined,
    folders.map((folder) => folder.path),
  )
  const found = folders.find((folder) => folder.path === path)
  return found && !found.own
    ? { id: folderDraft(found.path), name: found.name, key: found.path, folder: true }
    : undefined
}
