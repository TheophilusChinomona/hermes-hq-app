import type { Preferences } from '../store'
import { defaultPins, workPages, type Destination } from '../workspace'
import {isPluginPage} from './pluginPages'
import {railLayout,type RailLayout} from './rail'
import { clawPlaces } from './clawSections'
import { swatches } from './types'
import { dictationShortcut } from './dictationShortcut'

export const backupLimit = 65536
const format = 'hq-bot.preferences'
export const backupDefaults = {
  theme: 'system',
  accent: 'bot',
  linkPreviews:true,
  openLinksIn:'system',
  showSteps: true,
  toolLayout: 'line',
  keepSteps: true,
  richCards: true,
  fileChanges: 'folded',
  readableThoughts: false,
  compact: false,
  inspector: true,
  sidebarWidth: 280,
  infoWidth: 320,
  browserWidth: 520,
  workspacePins: [...defaultPins],
  nativePins: [] as string[],
} satisfies Partial<Preferences>
// Inert IDs survive subsequent exports. Never append unrecognized IDs to
// either live navigation list, even if a future version introduces a match.
type Backup = Partial<Pick<Preferences, keyof typeof backupDefaults>> & { unavailablePins?: string[];railLayout?:RailLayout;dictationKey?:string }
export type BackupPreview = { appearance: Backup; layout: Backup; destinations: Backup; shortcut?: Backup; ignored: number }
export type Group = 'appearance' | 'layout' | 'destinations' | 'shortcut'
const aliases: Record<string, string> = {
  'openclaw-skills': 'openclaw:skills',
  'openclaw-plugins': 'openclaw:plugins',
  pinned: 'tiles',
  kanban: 'board',
  favorites: 'quick-actions',
  quickactions: 'quick-actions',
  routines: 'jobs',
  subagents: 'activity',
  passwords: 'vault',
}
const bad = 'Choose a valid HQ Bot settings file or a list of HQ destination IDs.'
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function isClawPin(raw: string) {
  const name = raw.toLowerCase().replace(/^page\./, '')
  return (
    Object.hasOwn(clawPlaces, name) ||
    (name.startsWith('openclaw-') && Object.hasOwn(clawPlaces, 'openclaw:' + name.slice(9)))
  )
}
function ids(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    value.some(
      (v) =>
        typeof v !== 'string' ||
        (!/^(?:config:)?[a-z][a-z0-9.-]{0,55}$/i.test(v) && !isClawPin(v) && !isPluginPage(v.replace(/^page\./i, ''))) ||
        /^(?:sk-|ghp-|ghs-|xox|bearer|token-|secret-|password-|api-key-)/i.test(v),
    )
  )
    throw new Error('A destination ID is invalid.')
  return value
}
export function readBackup(text: string, native: readonly string[]): BackupPreview {
  if (new TextEncoder().encode(text).length > backupLimit)
    throw new Error('Choose a settings file no larger than 64 KB.')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(bad)
  }
  if (Array.isArray(parsed)) parsed = { pins: parsed }
  if (!object(parsed)) throw new Error(bad)
  const envelope = parsed.format !== undefined
  if (envelope && (parsed.format !== format || parsed.version !== 1 || !object(parsed.preferences)))
    throw new Error('This settings format or version is unsupported.')
  const source = envelope ? (parsed.preferences as Record<string, unknown>) : parsed
  // Legacy clients may supply pin lists. Never interpret a Bot roster's
  // "pinned" array as workspace destinations.
  const pinKey = ['hqn.tabOrder','tabOrder','pins', 'pinnedDestinations', 'pinnedTabs', 'pinnedPages', 'workspacePins'].find((k) =>
    Object.hasOwn(source, k),
  )
  const key = envelope && Object.hasOwn(source, 'dictationKey') ? 'dictationKey' : 'hqn.dictationShortcut'
  const stored = source[key]
  const shortcut = typeof stored === 'string' && (stored === '' || dictationShortcut(stored, true))
    ? { dictationKey: stored } : undefined
  if (!envelope && !pinKey && !shortcut) {
    if (
      ['model', 'terminal', 'gateway', 'tools', 'memory', 'agent', 'mcp_servers', 'providers', 'voice', 'approvals', 'display'].some(
        (k) => Object.hasOwn(parsed, k),
      )
    )
      throw new Error(
        'This is a Hermes gateway settings file. Open Settings → System → Gateway settings backup to import it.',
      )
    throw new Error(bad)
  }
  const appearance: Backup = {},
    layout: Backup = {},
    destinations: Backup = {}
  const used = new Set<string>()
  if (shortcut) used.add(key)
  if (envelope) {
    if ('theme' in source) {
      const theme = source.theme
      if (theme !== 'light' && theme !== 'dark' && theme !== 'system') throw new Error('Unsupported theme.')
      appearance.theme = theme
    }
    if ('accent' in source) {
      if (
        typeof source.accent !== 'string' ||
        (source.accent !== 'bot' && source.accent !== 'theme' && !Object.values(swatches).includes(source.accent))
      )
        throw new Error('Choose a supported accent color.')
      appearance.accent = source.accent
    }
    if ('toolLayout' in source) {
      const value = source.toolLayout
      if (
        value !== 'line' &&
        value !== 'rows' &&
        value !== 'bubbles' &&
        value !== 'bottom' &&
        value !== 'header'
      )
        throw new Error('Unsupported tool call layout.')
      appearance.toolLayout = value
    }
    if ('fileChanges' in source) {
      const value = source.fileChanges
      if (value !== 'folded' && value !== 'expanded' && value !== 'hidden') throw new Error('Unsupported file change layout.')
      appearance.fileChanges = value
    }
    if('openLinksIn' in source){
      const choice=source.openLinksIn
      if(choice!=='system'&&choice!=='chat')throw Error('Choose a supported link destination.')
      appearance.openLinksIn=choice
      used.add('openLinksIn')
    }
    for (const key of ['linkPreviews','showSteps', 'keepSteps', 'richCards', 'readableThoughts', 'compact', 'inspector'] as const) {
      if (!(key in source)) continue
      const value = source[key]
      if (typeof value !== 'boolean') throw new Error('An appearance or layout choice is invalid.')
      const group = key === 'compact' || key === 'inspector' ? layout : appearance
      group[key] = value
    }
    for (const [key, min, max] of [
      ['sidebarWidth', 240, 400],
      ['infoWidth', 284, 450],
      ['browserWidth', 360, 960],
    ] as const) {
      if (!(key in source)) continue
      const width = source[key]
      if (typeof width !== 'number' || !Number.isFinite(width) || width < min || width > max)
        throw new Error('A pane width is outside the supported range.')
      layout[key] = width
    }
    for (const k of [...Object.keys(appearance), ...Object.keys(layout)]) used.add(k)
  }
  if (pinKey || 'nativePins' in source) {
    const workspace = new Set<Destination>(),
      tools = new Set<string>(),
      unknown = new Set<string>()
    const order:string[]=[]
    const pins = [
      ...(pinKey ? ids(source[pinKey]) : []),
      ...('nativePins' in source ? ids(source.nativePins) : []),
    ]
    if (pinKey) used.add(pinKey)
    used.add('nativePins')
    for (const raw of pins) {
      const name = raw.toLowerCase().replace(/^page\./,'')
      const claw = name.startsWith('openclaw-') && Object.hasOwn(clawPlaces, 'openclaw:' + name.slice(9))
        ? 'openclaw:' + name.slice(9)
        : undefined
      const page = raw.replace(/^page\./i, '')
      const id =
        isPluginPage(page) ? page : name === 'workspace'
          ? (source.workspace ?? source.workspaceSlot) === 'artifacts'
            ? 'artifacts'
            : 'board'
          : claw
            ? claw
            : Object.hasOwn(aliases, name)
              ? aliases[name]
              : name
      if(id==='more')continue
      if(id==='bots')order.push(id)
      else if(id==='separator'||/^separator-\d{1,3}$/.test(id))order.push(id==='separator'?'separator-'+order.length:id)
      else if(workPages.includes(id as Destination)){workspace.add(id as Destination);order.push(id)}
      else if(isPluginPage(raw)){tools.add(raw);order.push(raw)}
      else if(native.includes(id)||id==='sessions'||id==='gateway'){tools.add(id);order.push(id)}
      else unknown.add(raw)
    }
    if ('unavailablePins' in source) {
      used.add('unavailablePins')
      for (const id of ids(source.unavailablePins)) unknown.add(id)
    }
    if (unknown.size > 100) throw new Error('Too many unavailable destination IDs.')
    if ((pinKey && ids(source[pinKey]).length === 0) || workspace.size)
      destinations.workspacePins = [...workspace]
    if (('nativePins' in source && ids(source.nativePins).length === 0) || tools.size)
      destinations.nativePins = [...tools]
    if (unknown.size) destinations.unavailablePins = [...unknown]
    if(order.length||'railLayout' in source){
      const saved=source.railLayout
      if(saved!==undefined&&!object(saved))throw new Error(bad)
      const pins={workspacePins:[...workspace],nativePins:[...tools]}
      const explicit=object(saved)
      const layout=railLayout({...pins,railLayout:explicit?
        {order:ids(saved.order),hidden:ids(saved.hidden)}:
        {order,hidden:pinKey&&['hqn.tabOrder','tabOrder','pinnedTabs'].includes(pinKey)&&!order.includes('bots')&&order.includes('sessions')?['bots']:[]}})
      if(explicit||layout.hidden.length||layout.order.join()!==railLayout(pins).order.join())destinations.railLayout=layout
      if(order.includes('bots')&&!workspace.size)destinations.workspacePins=[]
    }
  }
  if (!shortcut && ![appearance, layout, destinations].some((group) => Object.keys(group).length)) throw new Error(bad)
  return { appearance, layout, destinations, ...(shortcut && {shortcut}), ignored: Object.keys(source).filter((k) => !used.has(k)).length }
}

export function writeBackup(prefs: Backup, native: readonly string[]) {
  const projection = Object.fromEntries(
    [...Object.keys(backupDefaults), 'unavailablePins','railLayout','dictationKey']
      .filter((k) => Object.hasOwn(prefs, k)&&prefs[k as keyof Backup]!==undefined)
      .map((k) => [k, prefs[k as keyof Backup]]),
  )
  const { appearance, layout, destinations, shortcut } = readBackup(
    JSON.stringify({ format, version: 1, preferences: projection }),
    native,
  )
  return JSON.stringify(
    { format, version: 1, preferences: { ...appearance, ...layout, ...destinations, ...shortcut } },
    null,
    2,
  )
}
export function chooseBackup(current: Backup, preview: BackupPreview, groups: Group[]) {
  const change: Backup = {}
  for (const group of groups) Object.assign(change, preview[group])
  if((change.nativePins||change.workspacePins)&&!change.railLayout&&current.railLayout)change.railLayout=undefined
  if (change.unavailablePins) {
    change.unavailablePins = [...new Set([...(current.unavailablePins ?? []), ...change.unavailablePins])]
    if (change.unavailablePins.length > 100)
      throw new Error('There are too many unavailable destination IDs to merge.')
  }
  return change
}
