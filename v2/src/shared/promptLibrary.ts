export type SavedPrompt = { id: string; title: string; text: string; favorite?: boolean; updated?: number }
export type DeletedPrompt = { index: number; prompt: SavedPrompt }

/** The list's name for a prompt: its title, else its first line that has words. */
export function promptTitle(prompt: Pick<SavedPrompt, 'title' | 'text'>) {
  const title = prompt.title.trim()
  if (title) return title
  const line = prompt.text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean)
  return line ? Array.from(line).slice(0, 80).join('') : 'Untitled Prompt'
}
/** New prompts go on top. An edited one keeps its place. */
export const storePrompt = (list: SavedPrompt[], prompt: SavedPrompt) =>
  list.some((s) => s.id === prompt.id)
    ? list.map((s) => (s.id === prompt.id ? prompt : s))
    : [prompt, ...list]

export const inOrder = (list: SavedPrompt[]) =>
  [...list].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))

/** Moves a prompt to another's place. Starred prompts stay on top, so a move stays inside its own part of the list. */
export function movePrompt(list: SavedPrompt[], id: string, over: string) {
  const starred = !!list.find((s) => s.id === id)?.favorite
  const lane = list.filter((s) => !!s.favorite === starred)
  const from = lane.findIndex((s) => s.id === id)
  const to = lane.findIndex((s) => s.id === over)
  if (from < 0 || to < 0 || from === to) return list
  lane.splice(to, 0, ...lane.splice(from, 1))
  let next = 0
  return list.map((s) => (!!s.favorite === starred ? lane[next++] : s))
}
export function deletePrompt(list: SavedPrompt[], id: string): { list: SavedPrompt[]; gone?: DeletedPrompt } {
  const index = list.findIndex((s) => s.id === id)
  if (index < 0) return { list }
  return { list: list.filter((s) => s.id !== id), gone: { index, prompt: list[index] } }
}
/** Undo: back at the place it had, unless it was saved again since. */
export function restorePrompt(list: SavedPrompt[], gone: DeletedPrompt) {
  if (list.some((s) => s.id === gone.prompt.id)) return list
  return list.toSpliced(Math.min(gone.index, list.length), 0, gone.prompt)
}
