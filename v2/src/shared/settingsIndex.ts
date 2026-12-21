import { fieldLabel, matchWords, words } from './agent'
import { record, string } from './identity'

export type FieldInfo = { key: string; description: string }

// Index schema metadata only. Never include defaults, examples, options or values.
export function schemaIndex(response: Record<string, unknown>): FieldInfo[] {
  return Object.entries(record(response.fields ?? response)).flatMap(([key, entry]) => {
    if (!/^[\w.-]{1,200}$/.test(key) || !Object.hasOwn(record(entry), 'type')) return []
    return [{ key, description: string(record(entry).description).slice(0, 500) }]
  })
}

const aliases: Record<string, string> = {
  'agent.reasoning_effort': 'thinking level',
  'delegation.reasoning_effort': 'thinking level',
  'display.show_reasoning': 'thinking thoughts show thinking',
  model_context_length: 'max context maximum context size token limit num ctx',
}

export function fieldMatches(fields: FieldInfo[], query: string) {
  const term = words(query)
  const rank = (key: string) => words(key) === term ? 0 : words(key).endsWith(' ' + term) ? 1 :
    words(fieldLabel(key)) === term ? 2 : matchWords(key, term) ? 3 : 4
  return fields.filter(({ key, description }) =>
    matchWords([key, fieldLabel(key), aliases[key], description].join(' '), term),
  ).sort((a, b) => rank(a.key) - rank(b.key))
}
