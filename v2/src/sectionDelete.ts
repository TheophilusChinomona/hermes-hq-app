import { create } from 'zustand'
import { isOpenClaw } from './shared/availability'
import { errorText } from './shared/identity'
import { uiText } from './shared/localization'
import { readOnlyMessage } from './shared/readOnly'
import { editBot, get, pref, toast } from './store'

export const unassigned = 'Unassigned'
type Deletion = {
  name: string
  index: number
  collapsed: boolean
  members: string[]
  undone: boolean
  writes: Promise<void>
}
export const useSectionDelete = create<{
  /** Waiting for the person to confirm. */
  ask?: { name: string; message: string }
  /** Deleted here while its members are still being written. */
  pending: string[]
  undo?: Deletion
  failed?: { name: string; error: string }
}>(() => ({ pending: [] }))
const update = useSectionDelete.setState
let timer: ReturnType<typeof setTimeout> | undefined

/** What deleting a section does to the bots and group chats in it; nothing for an empty one. */
export function sectionDeleteMessage(bots: number, rooms: number): string | undefined {
  const count = (key: string) => uiText(key).replace('%b', String(bots)).replace('%r', String(rooms))
  if (!bots && !rooms) return
  if (!rooms)
    return bots === 1 ? uiText('Its bot moves to Unassigned.') : count('Its %b bots move to Unassigned.')
  if (!bots)
    return rooms === 1
      ? uiText('Its group chat moves to Unassigned.')
      : count('Its %r group chats move to Unassigned.')
  return count(
    bots === 1
      ? rooms === 1
        ? 'Its %b bot and %r group chat move to Unassigned.'
        : 'Its %b bot and %r group chats move to Unassigned.'
      : rooms === 1
        ? 'Its %b bots and %r group chat move to Unassigned.'
        : 'Its %b bots and %r group chats move to Unassigned.',
  )
}

/** Puts a section back where it was in the saved order. */
export function restoreSection(sections: string[], name: string, index: number) {
  if (sections.includes(name)) return sections
  const next = [...sections]
  next.splice(index < 0 ? next.length : Math.min(index, next.length), 0, name)
  return next
}

export function askDeleteSection(name: string) {
  const members = get().bots.filter((bot) => bot.section === name)
  const rooms = members.filter((bot) => bot.members).length
  const message = sectionDeleteMessage(members.length - rooms, rooms)
  if (message) update({ ask: { name, message } })
  else deleteSection(name)
}
export const cancelDeleteSection = () => update({ ask: undefined })

function putBack(deletion: Deletion) {
  const { prefs } = get()
  pref({
    sections: restoreSection(prefs.sections, deletion.name, deletion.index),
    ...(deletion.collapsed ? { collapsed: [...new Set([...prefs.collapsed, deletion.name])] } : {}),
  })
  update((s) => ({ pending: s.pending.filter((name) => name !== deletion.name) }))
}

export function deleteSection(name: string) {
  const { bots, prefs, host } = get()
  update({ ask: undefined, failed: undefined })
  if (useSectionDelete.getState().pending.includes(name)) return
  const members = bots.filter((bot) => bot.section === name)
  if (host?.readOnly && !isOpenClaw(host) && members.some((bot) => !bot.members))
    return update({ failed: { name, error: uiText(readOnlyMessage) } })
  const deletion: Deletion = {
    name,
    index: prefs.sections.indexOf(name),
    collapsed: prefs.collapsed.includes(name),
    members: members.map((bot) => bot.id),
    undone: false,
    writes: Promise.resolve(),
  }
  // The list drops the section at once. Each member then moves in its own write, in order.
  pref({
    sections: prefs.sections.filter((section) => section !== name),
    collapsed: prefs.collapsed.filter((section) => section !== name),
  })
  clearTimeout(timer)
  timer = setTimeout(() => update((s) => (s.undo === deletion ? { undo: undefined } : {})), 8000)
  update((s) => ({ pending: [...s.pending, name], undo: deletion }))
  deletion.writes = write(deletion)
}

async function write(deletion: Deletion) {
  const { name } = deletion
  try {
    for (const id of deletion.members) {
      if (deletion.undone) return
      // Someone may have filed the bot elsewhere since.
      if (get().bots.find((bot) => bot.id === id)?.section === name)
        await editBot(id, { section: unassigned })
    }
    if (!deletion.undone) update((s) => ({ pending: s.pending.filter((section) => section !== name) }))
  } catch (error) {
    if (deletion.undone) return
    putBack(deletion)
    update((s) => ({
      failed: { name, error: errorText(error) },
      ...(s.undo === deletion ? { undo: undefined } : {}),
    }))
  }
}

export async function undoDeleteSection() {
  const deletion = useSectionDelete.getState().undo
  if (!deletion || deletion.undone) return
  deletion.undone = true
  clearTimeout(timer)
  update({ undo: undefined })
  putBack(deletion)
  await deletion.writes
  try {
    for (const id of deletion.members)
      if (get().bots.find((bot) => bot.id === id)?.section === unassigned)
        await editBot(id, { section: deletion.name })
  } catch (error) {
    toast(error)
  }
}
