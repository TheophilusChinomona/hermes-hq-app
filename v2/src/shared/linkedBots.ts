import type { GatewaySection } from './gateways'

// Each desktop window has its own account storage. Only cache display labels and
// identifiers for the selected rows. In particular, never persist attention IDs.
export type LinkedBot = { profile: string; name: string; individual: boolean }
export type LinkedSource = { id: string; name: string; all: boolean; bots: LinkedBot[] }
export type LinkChange = { id: string; profile?: string; enabled: boolean }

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
      bots.set(bot.profile, { profile: bot.profile, name: bot.name, individual: bot.individual === true })
    }
    if (all || bots.size)
      sources.set(source.id, { id: source.id, name: source.name, all, bots: [...bots.values()] })
  }
  return [...sources.values()]
}

export function linkChoices(source: GatewaySection, saved?: LinkedSource) {
  return source.state === 'online' ? source.bots.filter((b) => validProfile(b.profile)) : (saved?.bots ?? [])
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
    const selected = new Set(previous?.bots.filter((b) => b.individual).map((b) => b.profile))
    if (edit?.profile && !all) {
      if (edit.enabled) selected.add(edit.profile)
      else selected.delete(edit.profile)
    }
    const bots: LinkedBot[] = []
    for (const { profile, name } of linkChoices(source, previous)) {
      const individual = selected.has(profile)
      if (all || individual) bots.push({ profile, name, individual })
    }
    if (all || bots.length) links.push({ id, name, all, bots })
  }
  return links
}

export type LinkedTarget = { id: string; profile: string }
export type LinkedView = {
  rows: { role: 'user' | 'assistant' | 'error'; text: string }[]
  running: boolean
  blocked?: string
  disconnected?: boolean
}
export type LinkedRequest =
  | ({ action: 'open'; token: string } & LinkedTarget)
  | { action: 'send'; token: string; text: string }
  | { action: 'close'; token: string }
