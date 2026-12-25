import type { HQTask } from './tasks'

/** A task keeps up to ten tags of 30 characters. */
export const tagLimit = 10
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** "#design, studio" as tags: no marks, no near duplicates. */
export function tagCandidates(text: string) {
  const out: string[] = []
  for (const part of text.split(/[,\n]/)) {
    const tag = part.trim().replace(/^#+/, '').trim().slice(0, 30)
    if (tag && !out.some((item) => same(item, tag))) out.push(tag)
  }
  return out
}

/** The tags in use, the most used first, each in the spelling it was first given. */
export function allTags(tasks: Pick<HQTask, 'tags'>[]) {
  const known = new Map<string, { tag: string; count: number }>()
  for (const raw of tasks.flatMap((task) => task.tags ?? [])) {
    const tag = raw.trim()
    if (!tag) continue
    const entry = known.get(tag.toLowerCase())
    if (entry) entry.count++
    else known.set(tag.toLowerCase(), { tag, count: 1 })
  }
  return [...known.values()]
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .map(({ tag }) => tag)
}

/** What the tag field holds, and which tags to offer under it. A half-typed last word narrows them. */
export function tagChoices(text: string, known: string[]) {
  const selected = tagCandidates(text)
  const typed = (/[^,\n]*$/.exec(text)?.[0] ?? '').trim().replace(/^#+/, '').trim()
  const filter = typed && !known.some((tag) => same(tag, typed)) ? typed.toLowerCase() : ''
  const shown = [
    ...selected.filter((tag) => !known.some((item) => same(item, tag)) && !same(tag, filter)),
    ...known,
  ]
  const matches = filter ? shown.filter((tag) => tag.toLowerCase().includes(filter)) : shown
  return { selected, filter, slots: Math.max(0, tagLimit - selected.length), shown: matches }
}

/** The field after one of the offered tags is switched on or off. */
export function toggleTag(text: string, tag: string, known: string[]) {
  const { selected, filter } = tagChoices(text, known)
  if (selected.some((item) => same(item, tag))) return selected.filter((item) => !same(item, tag)).join(', ')
  // The word that found this tag was a search for it.
  const kept =
    filter && tag.toLowerCase().includes(filter) ? selected.filter((item) => !same(item, filter)) : selected
  return kept.length < tagLimit ? [...kept, tag].join(', ') : text
}
