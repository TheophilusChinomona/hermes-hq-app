import type { CanonicalSessionListRow } from '../../vendor/hermes/gateway-contract.generated'
import { storedId } from './identity'
import { owningFolder } from './projectChats'
import { sessionMatchesText } from './sessionSearch'
import { ordinaryChat } from './sessionVisibility'

export type ProjectMatch = { row: CanonicalSessionListRow; excerpt?: string; archived: boolean }
export type ProjectSearchScope = {
  text: string
  key: string
  // Every saved folder, and the ones that belong to this project.
  roots: string[]
  own: ReadonlySet<string>
  // Chats already listed on the page, and ones it has listed before.
  known: (profile: string, sid: string, folder?: string) => boolean
  // Resolves a chat with no folder of its own to its project on the gateway.
  owners: (profile: string, ids: ReadonlySet<string>) => Promise<ReadonlyMap<string, string>>
  ids: ReadonlySet<string>
  // Home has no folder of its own. It takes the chats no project does.
  home?: (profile: string, row: CanonicalSessionListRow) => boolean
}

// Every chat here shares the project's folder, so its path is not a match.
export const matchesInProject = (row: CanonicalSessionListRow, text: string, bot = '') =>
  sessionMatchesText({ ...row, cwd: null, workspace: null }, text, bot)

// A chat's saved folder decides. Ask the gateway only about chats without one.
export async function projectMatches(
  profile: string,
  matches: ProjectMatch[],
  { text, key, roots, own, known, owners, ids, home }: ProjectSearchScope,
) {
  const found = new Map<string, ProjectMatch>()
  const unsure = new Map<string, ProjectMatch>()
  for (const match of matches) {
    const sid = storedId(match.row)
    if (!sid || !ordinaryChat(match.row) || (!match.excerpt && !matchesInProject(match.row, text))) continue
    const folder = match.row.cwd || match.row.workspace || undefined
    const inside = home
      ? home(profile, match.row)
      : known(profile, sid, folder) || own.has(owningFolder(folder, roots) ?? '')
    const into =
      home && !inside ? undefined : inside ? found : !folder || key.startsWith('id:') ? unsure : undefined
    if (!into) continue
    const old = into.get(sid)
    into.set(sid, {
      row: { ...match.row, ...old?.row },
      excerpt: old?.excerpt || match.excerpt,
      archived: old ? old.archived && match.archived : match.archived,
    })
  }
  if (unsure.size && ids.size) {
    const owned = await owners(profile, new Set(unsure.keys()))
    for (const [sid, match] of unsure) if (ids.has(owned.get(sid) ?? '')) found.set(sid, match)
  }
  return found
}
