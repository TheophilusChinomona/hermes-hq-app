import { record } from '../src/shared/identity'

// The names the reader sees, for the add-on to write on a Task Page. Only Bots
// this gateway has, and nothing longer than the add-on itself accepts.
export function pageNames(input: unknown, known: (id: string) => boolean) {
  const names: Record<string, string> = {}
  for (const [id, value] of Object.entries(record(input)).slice(0, 100)) {
    const name =
      typeof value === 'string'
        ? value
            .replace(/[\x00-\x1f\x7f]+/g, ' ')
            .trim()
            .slice(0, 60)
        : ''
    if (name && known(id)) names[id] = name
  }
  return names
}
