// The iPhone files a pinned Bot in a section of its own, "Pinned", so apps without a pinned area show the pins together.
// The section the Bot came from waits in `pinnedFrom`: an id and name, null for none, false once it is unpinned.
import { record, string } from './identity'

type Meta = Record<string, unknown>
export const pinnedSectionId = 'hermes-hq-pinned'
const home = (meta: Meta) => {
  const { id, name } = record(meta.pinnedFrom)
  return typeof id === 'string' && id ? { id, name: string(name).trim() } : undefined
}

/** Filed under Pinned by hand, with no home recorded, reads as pinned on the iPhone too. */
export const filedAsPinned = (meta: Meta) =>
  meta.sectionId === pinnedSectionId && meta.pinnedFrom !== null && !home(meta)

/** The section to show and change for a Bot. A pinned one shows the section it goes back to. */
export function shownSection(meta: Meta): { id: string; name: string } | undefined {
  const id = string(meta.sectionId)
  if (id === pinnedSectionId) return home(meta)
  const name = string(meta.sectionName).trim()
  return name ? { id, name } : undefined
}

/** A section renamed elsewhere: a pinned Bot can still hold its old name. The Bots filed in it now know the new one. */
export function currentHome(meta: Meta, names: ReadonlyMap<string, string>): Meta {
  const back = home(meta)
  const name = back && names.get(back.id)
  return back && name && name !== back.name
    ? { ...meta, pinnedFrom: { ...record(meta.pinnedFrom), name } }
    : meta
}

/** Files a Bot in a section, or in none. One that waits in Pinned stays there, and goes to the new section when unpinned. */
export function fileSection(meta: Meta, section?: { id: string; name: string }) {
  if (meta.sectionId === pinnedSectionId) {
    if (filedAsPinned(meta)) meta.pinned = true
    meta.pinnedFrom = section ?? null
  } else {
    meta.sectionId = section?.id ?? null
    meta.sectionName = section?.name ?? null
  }
}

/** An unpinned Bot leaves the Pinned section for the one it came from. */
export function leavePinned(meta: Meta) {
  if (meta.pinned === true || meta.sectionId !== pinnedSectionId) return
  const back = home(meta)
  meta.sectionId = back?.name ? back.id : null
  meta.sectionName = back?.name || null
  meta.pinnedFrom = false
}
