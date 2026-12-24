import type {
  CommandsCatalogResult,
  CompleteSlashResult,
} from '../../vendor/hermes/gateway-contract.generated'
import { chatPrompts, chatReports } from './agent'
import { freeText, goalStep, loopStep, reviewAgents } from './commandPlan'
import type { Attachment } from './types'

export type CommandCatalog = CommandsCatalogResult
export const queueHoldWarning = 'Queued messages are paused for now. They may send if Hermes restarts.'
export type CommandRequest = {
  profile: string
  sid: string
  command: string
  name: string
  revision?: number
  generation?: number
  reviewed?: boolean
  files?: Attachment[]
}
export type CommandReply =
  | { kind: 'output'; text: string; filesUsed?: boolean }
  | { kind: 'alias'; command: string }
  | { kind: 'prefill'; draft: string; notice?: string }
  | { kind: 'message'; command: string; token: string; notice?: string }
export type CommandEntry = {
  id: string
  command: string
  kind: 'report' | 'btw' | 'bg' | 'compress'
  state: 'starting' | 'waiting' | 'done' | 'lost' | 'failed'
  text: string
  time: number
}
const aliases = new Map(
  Object.entries({
    reset: 'new',
    clear: 'new',
    commands: 'help',
    fork: 'branch',
    sessions: 'resume',
    switch: 'resume',
    compact: 'compress',
    q: 'queue',
    side: 'btw',
    background: 'bg',
  }),
)
const dedicated = new Set([
  'undo', 'retry',
  'new',
  'stop',
  'branch',
  'title',
  'help',
  'resume',
  'model',
  'reasoning',
  'yolo',
  'compress',
  'queue',
  'btw',
  'bg',
  'tools',
  'reload',
  'save',
  'approvals',
])
const executor = new Set(['goal', 'loop', ...reviewAgents, 'cron', 'curator', 'kanban', 'insights', 'fast', 'toolsets'])
const kanbanReads = new Set([
  'help',
  '--help',
  '-h',
  '?',
  'list',
  'ls',
  'show',
  'stats',
  'assignees',
  'context',
  'runs',
  'log',
  'diagnostics',
  'diag',
])
const token = /^\/[a-z0-9][\w.:-]{0,127}$/i
const slash = (key: string) => '/' + key.replace(/^\//, '').toLowerCase()
const own = <T>(map: Record<string, T> | undefined, key: string) =>
  map && Object.hasOwn(map, key) ? map[key] : undefined

export function commandInput(value: string) {
  const match = /^(\/[\w.:-]*)(?:\s+([\s\S]*))?$/.exec(value.trim())
  return match ? { word: match[1].toLowerCase(), arg: match[2] || '' } : undefined
}

export const accessMessage = 'Review the approval setting in the Bot’s main chat. Nothing was sent.'

// Message templates, retries and room addressing can bypass the composer.
// An access request must only reach the session-scoped settings review.
export function approvalRequest(text: string) {
  const plain = text.trimStart().replace(/^(?:@[\w.-]+\s+)+/, '')
  return /^(?:\/(?:q|queue)\s+)*\/(?:yolo|approvals)(?=\s|$)/i.test(plain)
}

export function catalogEntries(catalog: CommandCatalog) {
  return (Array.isArray(catalog.pairs) ? catalog.pairs : []).filter(
    (row) => Array.isArray(row) && typeof row[0] === 'string' && token.test(row[0]),
  )
}

export type CommandKind = 'local' | 'report' | 'prompt' | 'skill' | 'plugin' | 'quick' | 'unavailable'
export interface CommandMatch {
  name: string
  kind: CommandKind
  detail: string
  refusal?: string
  busy?: boolean
}

// Never let an alias in a profile reassign a local action (especially /yolo).
// A catalog alias resolves only to a command in this same session's catalog.
export function resolveCommand(
  catalog: CommandCatalog,
  word: string,
  pairs?: ReadonlyMap<string, string[]>,
): CommandMatch {
  const raw = slash(word)
  const seen = new Set<string>()
  let key = raw
  const unavailable = (refusal: string): CommandMatch => ({
    name: key.slice(1),
    kind: 'unavailable',
    detail: '',
    refusal,
  })
  if (!token.test(key)) return unavailable('Choose a command from this Bot’s list.')
  while (true) {
    if (seen.size >= 12 || seen.has(key)) return unavailable('This command has a circular alias.')
    seen.add(key)
    const name = key.slice(1)
    const retired =
      own(catalog.retired, key) ??
      own(catalog.retired, name) ??
      own(catalog.retired, key.replaceAll('_', '-'))
    if (retired !== undefined)
      return unavailable((typeof retired === 'string' && retired) || 'This command has been retired.')
    const to =
      aliases.get(name) ??
      (!dedicated.has(name) && !executor.has(name)
        ? (own(catalog.canon, key) ?? own(catalog.canon, name))
        : undefined)
    if (to === undefined) break
    if (typeof to !== 'string' || !token.test(slash(to)))
      return unavailable('This command has an invalid alias.')
    if (slash(to) === key) break
    key = slash(to)
  }
  const name = key.slice(1)
  const entries = pairs ?? new Map(catalogEntries(catalog).map((row) => [slash(row[0]), row]))
  const pair = entries.get(key) ?? entries.get(raw)
  const meta = own(catalog.commands, key) ?? own(catalog.commands, raw)
  const detail = typeof pair?.[1] === 'string' ? pair[1] : ''
  const result = (kind: CommandKind, busy = false): CommandMatch => ({ name, kind, detail, busy })
  if (!pair && !meta && !['new', 'stop', 'help', 'resume', 'save', 'undo', 'retry'].includes(name))
    return unavailable('This command isn’t available for this Bot.')
  if (dedicated.has(name))
    return result('local', ['btw', 'bg', 'queue', 'stop', 'help', 'new', 'resume'].includes(name))
  if (!pair || meta?.slash_exec === false || (executor.has(name) && meta?.slash_exec !== true))
    return unavailable('This gateway doesn’t allow ' + key + ' here.')
  if (executor.has(name)) return result('report')
  if (meta?.desktop) return unavailable('Use the matching control or the interactive client for ' + key + '.')
  if (chatReports.some((command) => command === name)) return result('report', true)
  if (chatPrompts.some((command) => command === name)) return result('prompt', true)
  if (own(catalog.skills, key) !== undefined) return result('skill', true)
  if (own(catalog.plugin_commands, key) !== undefined || own(catalog.plugin_commands, name) !== undefined)
    return result(
      'plugin',
      catalog.plugin_busy_commands?.some((cmd) => typeof cmd === 'string' && slash(cmd) === key),
    )
  if (
    catalog.categories?.some(
      (group) =>
        group.name === 'User commands' &&
        group.pairs?.some(([cmd]) => typeof cmd === 'string' && slash(cmd) === key),
    )
  )
    return result('quick')
  return unavailable('Use the matching control or the interactive client for ' + key + '.')
}

export function resumesGoal(arg: string) {
  return goalStep(arg) === 'resume'
}

export function commandRefusal(catalog: CommandCatalog, match: CommandMatch, arg: string) {
  if (match.refusal) return match.refusal
  const { name } = match
  if (arg.length > 31000 || arg.includes('\0')) return 'Shorten the command before running it.'
  if (name === 'undo' && arg && (!/^[1-9]\d*$/.test(arg) || !Number.isSafeInteger(Number(arg))))
    return 'Use /undo followed by a positive number of turns.'
  if (name === 'retry' && arg) return 'Use /retry without arguments.'
  const words = arg.trim().split(/\s+/)
  const first = words[0].toLowerCase()
  const allowed = own(catalog.commands, '/' + name)?.desktop_subcommands
  if (
    arg &&
    Array.isArray(allowed) &&
    !['undo', 'queue', 'title', 'compress', 'save'].includes(name) &&
    !allowed.includes(first)
  )
    return 'This gateway doesn’t allow that option for /' + name + '.'
  if (
    ['report', 'local'].includes(match.kind) &&
    !['new', 'title', 'queue', 'bg', 'btw', 'compress'].includes(name) &&
    !freeText(name, arg) &&
    /[\r\n]/.test(arg)
  )
    return 'Use a single line for this command.'
  if (name === 'goal')
    // A verification gate runs a shell command without another approval.
    return goalStep(arg) === 'gate'
      ? 'Verification commands can only be set in the interactive client.'
      : undefined
  if (name === 'loop' && loopStep(arg) === 'control' && /[\r\n]/.test(arg)) return 'Use a single line for this command.'
  if (name === 'loop' || reviewAgents.has(name)) return
  if (name === 'toolsets' && arg) return 'Use /toolsets without arguments to inspect tool sets.'
  if (name === 'tools' || name === 'cron')
    return arg && arg !== 'list' ? 'Only /' + name + ' list is available here.' : undefined
  if (name === 'reload')
    return ['skills', 'mcp'].includes(arg) ? undefined : 'Choose /reload skills or /reload mcp.'
  if (name === 'curator')
    return arg && arg !== 'status' ? 'Only /curator status is available here.' : undefined
  if (name === 'kanban')
    return arg && (!kanbanReads.has(words[0]) || words.slice(1).some((w) => !/^[\w.:/-]+$/.test(w)))
      ? 'Only read-only Kanban commands are available here.'
      : undefined
  if (name === 'fast')
    return arg && !/^(?:(?:on|off|normal|fast|auto|cold|ultrafast|ultra)(?: --global)?|status)$/.test(arg)
      ? 'Choose a speed or use /fast status.'
      : undefined
  if (name === 'insights')
    return arg && !/^(?:[1-9]\d{0,3}|week|month|all)$/.test(arg) ? 'Choose a period in days.' : undefined
  if (name === 'yolo')
    return arg && !['on', 'off', 'status'].includes(arg)
      ? 'Use /yolo, /yolo on, /yolo off or /yolo status.'
      : undefined
  if (arg && (match.kind === 'report' || name === 'stop')) return 'Use /' + name + ' without arguments here.'
}

export function queueCommand(arg: string) {
  const words = arg.trim().split(/\s+/)
  const [operation, ...values] = words
  const verb = operation.toLowerCase()
  const index = (value: string) => /^[1-9]\d{0,5}$/.test(value)
  if (!verb || (verb === 'list' && !values.length)) return 'list'
  if (
    (verb === 'clear' && !values.length) ||
    (verb === 'rm' && values.length === 1 && index(values[0])) ||
    (verb === 'move' && values.length === 2 && values.every(index)) ||
    (verb === 'edit' && values.length >= 1 && index(values[0]))
  )
    return 'manage'
  if (
    commandInput(arg) ||
    verb.startsWith('-') ||
    [
      'rm',
      'clear',
      'edit',
      'move',
      'remove',
      'delete',
      'drop',
      'reorder',
      'cancel',
      'flush',
      'pause',
      'resume',
    ].includes(verb) ||
    (verb === 'list' && /^[-\d]/.test(values[0]))
  )
    return 'invalid'
  return 'message'
}

export function reasoningCommand(arg: string) {
  const words = arg.toLowerCase().trim().split(/\s+/)
  const scope = words.filter((w) => ['-g', '--global', 'global', '-s', '--session', 'session'].includes(w))
  const values = words.filter((w) => !scope.includes(w))
  if (scope.length > 1 || values.length !== 1) return
  const value = values[0]
  const global = ['-g', '--global', 'global'].includes(scope[0])
  const display = ['show', 'hide', 'on', 'off', 'full', 'all', 'clamp', 'short', 'collapse'].includes(value)
  if (display && scope.length && !global) return
  if (!display && !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].includes(value))
    return
  return { value, scope: display || global ? ('global' as const) : ('session' as const), display }
}

export function modelCommand(arg: string) {
  const words = arg.trim().split(/\s+/).filter(Boolean)
  let model = '',
    provider = '',
    effort = '',
    scope = ''
  while (words.length) {
    const word = words.shift()!
    if (word === '--provider' && !provider && words[0] && !words[0].startsWith('-')) provider = words.shift()!
    else if (word === '--reasoning' && !effort && words[0]) {
      const setting = reasoningCommand(words.shift()!)
      if (!setting || setting.display) return
      effort = setting.value
    } else if (['--global', '-g', '--session', '-s'].includes(word) && !scope) scope = word
    else if (!model && !word.startsWith('-')) model = word
    else return
  }
  const global = ['--global', '-g'].includes(scope)
  if ((global && effort) || (model === 'reset' && (global || effort || provider))) return
  return { model, provider, effort, global }
}

export interface CommandTrigger {
  stage: 'name' | 'skill' | 'argument'
  text: string
  start: number
  end: number
}
export function commandTrigger(value: string, end: number): CommandTrigger | undefined {
  if (end <= 0 || end > value.length || /[\uD800-\uDBFF]/.test(value[end - 1])) return
  const before = value.slice(0, end)
  const word = before.match(/(?:^|\s)(\/[\w.:-]*)$/)?.[1]
  if (word && !/^[\\/]/.test(value.slice(end))) {
    const start = end - word.length
    const inline = !!before.slice(0, start).trim()
    if (inline && word === '/') return
    return { stage: inline ? 'skill' : 'name', text: word, start, end }
  }
  const text = before.trimStart()
  if (/^\/[\w.:-]+[ \t][^\r\n]*$/.test(text) && text.length <= 2048)
    return { stage: 'argument', text, start: end - text.length, end }
}

export interface CommandOption {
  label: string
  detail: string
  value: string
  start: number
  end: number
}
// A room has no private Bot session. These actions never fetch a member's
// command catalog or transmit a half-typed argument.
export function roomCommandOptions(trigger: CommandTrigger, running: boolean): CommandOption[] {
  if (trigger.stage !== 'name') return []
  const actions = [
    ['/find', 'Find in this group'],
    ['/save', 'Export this group · md, html or json · optional redact'],
    ['/help', 'List group commands'],
    ...(running ? [['/stop', 'Stop the current group discussion']] : []),
  ]
  return actions.filter(([label]) => label.startsWith(trigger.text.toLowerCase()))
    .map(([label, detail]) => ({label, detail, value: label, start: trigger.start, end: trigger.end}))
}

export function commandOptions(
  catalog: CommandCatalog,
  trigger: CommandTrigger,
  stars: string[],
  answer?: CompleteSlashResult,
): CommandOption[] {
  const { stage, text, start, end } = trigger
  if (stage === 'argument') {
    const word = text.split(/\s/, 1)[0]
    const match = resolveCommand(catalog, word)
    if (match.refusal || !Array.isArray(answer?.items)) return []
    const scalars = Array.from(text)
    const offset = answer.replace_from
    const prefix =
      typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0 && offset <= scalars.length
        ? scalars.slice(0, offset).join('')
        : text.slice(0, text.lastIndexOf(' ') + 1)
    if (prefix.length <= word.length) return []
    const seen = new Set<string>()
    return answer.items
      .flatMap((item) => {
        if (
          !item ||
          typeof item.text !== 'string' ||
          !item.text ||
          /[\0\r\n]/.test(item.text) ||
          seen.has(item.text) ||
          commandRefusal(catalog, match, (prefix + item.text).slice(word.length).trim())
        )
          return []
        seen.add(item.text)
        return [
          {
            label: item.display || item.text,
            detail: item.meta || '',
            value: item.text,
            start: start + prefix.length,
            end,
          },
        ]
      })
      .slice(0, 16)
  }
  const pairs = new Map(catalogEntries(catalog).map((row) => [slash(row[0]), row]))
  const keys = new Set(pairs.keys())
  if (stage === 'name' && text.length > 1) {
    for (const key of [...Object.keys(catalog.canon || {}), ...aliases.keys()]) {
      if (token.test(slash(key))) keys.add(slash(key))
    }
  }
  const q = text.toLowerCase()
  return [...keys]
    .filter((key) => key.startsWith(q))
    .flatMap((key) => {
      const match = resolveCommand(catalog, key, pairs)
      if (match.refusal || (stage === 'skill' && match.kind !== 'skill')) return []
      const rank = key === q ? -2 : stars.includes(key) ? stars.indexOf(key) - 1 : 100
      const detail = key === '/' + match.name ? match.detail : 'Alias for /' + match.name
      return [{ label: key, detail, value: key, start, end, rank }]
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 16)
}
