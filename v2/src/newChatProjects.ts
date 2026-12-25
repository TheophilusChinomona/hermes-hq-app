import { gatewayScope } from './sessionReads'
import { folderFor } from './shared/newChatChoices'
import { get } from './store'

// Where each Bot last started a chat, for the project list of a new chat. Kept on this Mac, per gateway.
const storage = 'hq.newChatProjects'
type Saved = Record<string, { last?: string; recent?: string[] }>
export const noProject = ''

function readAll(): Saved {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storage) || '{}')
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Saved) : {}
  } catch {
    return {}
  }
}
const slot = (profile: string) => JSON.stringify([gatewayScope(get().host, get().gatewayTabs?.id), profile])

export function newChatProjects(profile: string) {
  const { last, recent } = readAll()[slot(profile)] ?? {}
  return {
    last: typeof last === 'string' ? last : undefined,
    recent: Array.isArray(recent) ? recent.filter((key) => typeof key === 'string') : [],
  }
}

export function noteNewChatProject(profile: string, project: string = noProject) {
  const id = slot(profile),
    { [id]: _, ...others } = readAll(),
    { recent } = newChatProjects(profile)
  const next = {
    last: project,
    recent: project ? [project, ...recent.filter((key) => key !== project)].slice(0, 8) : recent,
  }
  try {
    localStorage.setItem(
      storage,
      JSON.stringify(Object.fromEntries([...Object.entries(others).slice(-199), [id, next]])),
    )
  } catch {
    /* A full disk only loses the shortcut. */
  }
}

export const foundFolder = (profile: string, cwd: string) =>
  window.hq.call('foundFolders', { profile }).then(
    (folders) => folderFor(folders, cwd),
    () => undefined,
  )
