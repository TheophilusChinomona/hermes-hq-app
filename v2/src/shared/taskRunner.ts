import { record, string } from './identity'

// Match TodoRunnerJobs on iPhone and iPad. A name alone can belong to a user.
const names = new Set(['Task prep', 'Task check', 'Task ideas', 'Goal check-in'])
const openings = [
  'Work through Tasks prep.',
  'Find task ideas for the user.',
  "Run your goals' weekly check-in.",
]

export function taskRunner(value: unknown) {
  const row = record(value)
  const name = string(row.name)
    .trim()
    .replace(/ \(Hermes HQ\)$/, '')
  return names.has(name) && openings.some((prefix) => (string(row.prompt) || string(row.prompt_preview)).trimStart().startsWith(prefix))
}
