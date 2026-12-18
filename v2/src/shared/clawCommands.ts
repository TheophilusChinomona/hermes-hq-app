import { record, string } from './identity'
import { maskSecrets } from './maskSecrets'

export type ClawCommand = {
  name: string
  aliases: string[]
  description: string
  category: string
  arguments: boolean
  choices: { name: string; label: string }[]
}
export type CommandOps = { clawCommands: [{ profile: string; sid?: string }, ClawCommand[]] }
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 500) : [])
const clean = (v: unknown, limit = 300) =>
  maskSecrets(string(v))
    .trim()
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .slice(0, limit)
const alias = (v: unknown) => {
  const name = string(v).replace(/^\//, '').toLowerCase()
  return name.length > 0 && name.length <= 200 && /^[\p{L}\p{N}_.:-]+$/u.test(name) ? '/' + name : ''
}
const base = [
  ['/new', 'Start a new chat'],
  ['/model', 'Choose a model for this chat'],
  ['/btw', 'Ask in Side Chat'],
  ['/stop', 'Stop the current reply'],
  ['/help', 'Show available chat commands'],
]
export const builtIns = base.map(([name, description]): ClawCommand => ({
  name,
  description,
  category: 'Chat',
  arguments: name === '/btw',
  aliases: name === '/btw' ? ['/side'] : name === '/help' ? ['/commands'] : [],
  choices: [],
}))
export function commandCatalog(value: unknown) {
  const seen = new Set([...builtIns.flatMap((item) => [item.name, ...item.aliases]), '/clear', '/reset'])
  const result: ClawCommand[] = []
  for (const raw of list(value)) {
    const d = record(raw)
    if (d.scope === 'native') continue
    const spellings = list(d.textAliases)
    const all = [...new Set((spellings.length ? spellings : [d.name]).map(alias).filter(Boolean))]
    if (!all.length || seen.has(all[0])) continue
    const [name, ...aliases] = all.filter((a) => !seen.has(a))
    for (const k of all) seen.add(k)
    const args = list(d.args)
    const choices = list(record(args[0]).choices).flatMap((raw) => {
      const item = record(raw)
      const value = string(item.value).trim()
      if (!value || value.length > 500 || clean(value, 500) !== value || /[\r\n]/.test(string(item.value)))
        return []
      return [{ name: value, label: clean(item.label) || value }]
    })
    const skill = d.source === 'skill'
    result.push({
      name,
      aliases,
      description: clean(d.description) || clean(d.skillDisplayName),
      category: skill ? 'Skills' : clean(d.category, 80) || 'Commands',
      arguments: skill || d.acceptsArgs === true || !!args.length,
      choices,
    })
  }
  return result
}
export type CommandPick = { label: string; insert: string; description: string; category: string }
export function commandOptions(entries: ClawCommand[], draft: string): CommandPick[] {
  const [word, ...args] = draft.toLowerCase().split(/\s+/)
  if (args.length > 1) return []
  if (args.length) {
    const command = entries.find((item) => item.name === word || item.aliases.includes(word))
    if (!command) return []
    return command.choices
      .filter((v) => (v.name + ' ' + v.label).toLowerCase().includes(args[0]))
      .map((v) => ({
        label: v.label,
        insert: word + ' ' + v.name,
        description: v.label === v.name ? '' : v.name,
        category: word,
      }))
  }
  return entries.flatMap((item) => {
    const selected = [item.name, ...item.aliases].find((a) => a.startsWith(word))
    if (!selected) return []
    return [
      {
        label: selected,
        insert: selected + (item.arguments ? ' ' : ''),
        description: item.description,
        category: item.category,
      },
    ]
  })
}
