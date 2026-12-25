import { record, string } from './identity'

export type NoteChange = { title: string; detail: string }
/** One build's note, in the shape scripts/release-notes.py checks for every platform. */
export type BuildNote = {
  build: string
  version: string
  summary: string
  groups: { name: string; changes: NoteChange[] }[]
  test: string[]
}

const groups = [
  ['new', 'New features'],
  ['improved', 'Improved'],
  ['fixed', 'Fixed'],
] as const
const kept = 12

const newer = (a: string, b: string) => {
  const left = a.split('.').map(Number),
    right = b.split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const by = (left[i] || 0) - (right[i] || 0)
    if (by) return by
  }
  return 0
}

/** The newest notes first. A damaged one is left out rather than shown half empty. */
export function readBuildNotes(raw: unknown[]): BuildNote[] {
  return raw
    .flatMap((value): BuildNote[] => {
      const note = record(value)
      const build = string(note.build),
        version = string(note.version),
        summary = string(note.summary)
      if (note.platform !== 'mac' || !/^\d+(\.\d+)*$/.test(build) || !version || !summary) return []
      const list = groups.flatMap(([key, name]) => {
        const changes = (Array.isArray(note[key]) ? note[key] : [])
          .map(record)
          .flatMap((item) =>
            string(item.title) ? [{ title: string(item.title), detail: string(item.detail) }] : [],
          )
        return changes.length ? [{ name, changes }] : []
      })
      if (!list.length) return []
      return [
        {
          build,
          version,
          summary,
          groups: list,
          test: (Array.isArray(note.test) ? note.test : []).filter(
            (step): step is string => typeof step === 'string' && !!step,
          ),
        },
      ]
    })
    .sort((a, b) => newer(b.build, a.build))
    .slice(0, kept)
}
