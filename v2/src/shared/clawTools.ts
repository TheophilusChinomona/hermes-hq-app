import { scheduleKind } from './clawSchedule'
import type { ClawWord } from './clawWords'

// Only named workflows and their screen-local controls cross the IPC boundary.
// Raw snapshots and credentials stay with the OpenClaw connection. Method names show only
// in Gateway diagnostics, where a typed call still goes through review and approval.
export const clawTools = {
  status: 'Gateway status',
  externalSessions: 'Import Sessions',
  usageReport: 'Usage report',
  agentManager: 'Manage agents',
  schedules: 'Manage scheduled jobs',
  liveWorkspace: 'Live workspace',
  sessionWorkspace: 'Session workspace',
  portals: 'Portals',
  worktrees: 'Worktrees',
  projects: 'Projects',
  cloudWorkers: 'Cloud workers',
  systems: 'Systems',
  agentFiles: 'Manage agent files',
  workboard: 'Manage Workboard',
  dashboards: 'Dashboards',
  taskProgress: 'Task progress',
  activity: 'Activity',
  logbook: 'Logbook',
  meetings: 'Meetings',
  custodian: 'Ask OpenClaw',
  questions: 'Questions',
  dreaming: 'Dreaming',
  wiki: 'Memory Wiki',
  memorySettings: 'Memory settings and search',
  memoryImport: 'Memory import',
  channelManager: 'Manage channels',
  mcp: 'MCP servers and apps',
  pluginManager: 'Manage plugins',
  workshop: 'Skill Workshop',
  skillLibrary: 'Skill library',
  skillManager: 'Manage skills and tools',
  themes: 'OpenClaw themes',
  diagnostics: 'Gateway diagnostics',
  updates: 'Gateway updates',
  profile: 'My profile',
  members: 'Gateway users',
  pairing: 'Devices and nodes',
  configuration: 'Configuration editor',
  labs: 'Labs',
  secrets: 'Gateway secrets',
  providers: 'Model providers',
  search: 'Web search',
  speech: 'Voice and wake words',
  approvals: 'Approval rules',
  decisions: 'Pending approvals',
}
export type ClawTool = keyof typeof clawTools
export const isClawTool = (key: string): key is ClawTool => Object.hasOwn(clawTools, key)
/** Something the gateway cannot continue without a person, and the page that settles it. */
/** `count` is how many are waiting, when more than one. */
export type ClawNeed = { title: string; detail: string; open: ClawTool; tone: 'wait' | 'bad'; count?: number }

export type ClawField = {
  key: string
  label: string
  choices?: { label: string; group?: string; detail?: string }[]
  // A schedule is one cron expression, interval or date, drawn as pickers.
  // An order is the list of choices in the sequence chosen, as a JSON list of their places.
  kind: 'checklist' | 'order' | 'text' | 'long' | 'secret' | 'select' | 'toggle' | 'number' | 'schedule'
  initial?: string
  private?: boolean
  markdown?: boolean
  verbatim?: boolean
  optional?: boolean
  options?: [string, string][]
  // The option names are HQ’s own words, so the app may translate them.
  // A list names the only options that are.
  ours?: boolean | string[]
  // This schedule belongs to a job that already runs.
  saved?: boolean
  help?: string
  limit?: number
  placeholder?: string
  // Values already in use, offered while typing a comma-separated list.
  suggest?: string[]
  // Whole values to pick from while typing. A pick replaces what is there.
  complete?: string[]
  // Ask only when another field has one of these values, or a schedule of that kind.
  when?: { key: string; is?: string[]; not?: string[]; schedule?: string }
  // A choice that starts these fields over.
  clears?: string[]
}
export function fieldShown(field: ClawField, fields: ClawField[], values: Record<string, string>): boolean {
  const { when } = field
  const owner = when && fields.find((f) => f.key === when.key)
  if (!when || !owner) return true
  const value = values[owner.key] ?? owner.initial ?? ''
  return (
    fieldShown(owner, fields, values) &&
    (!when.is || when.is.includes(value)) &&
    !when.not?.includes(value) &&
    (!when.schedule || scheduleKind(value) === when.schedule)
  )
}
const listed = (value: string) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
export function suggestions(names: string[] | undefined, value: string) {
  const taken = new Set(listed(value).map((s) => s.toLowerCase()))
  return (names ?? []).filter((name) => !taken.has(name.toLowerCase())).slice(0, 8)
}
// Whole values that fit what is typed. With nothing typed, the first twenty.
export function completions(all: string[] | undefined, typed: string) {
  if (!all?.length) return []
  const wanted = typed.trim().toLowerCase()
  if (!wanted) return all.slice(0, 20)
  return all.filter((name) => name.toLowerCase().includes(wanted) && name !== typed.trim()).slice(0, 12)
}
export const addValue = (value: string, name: string) => [...listed(value), name].join(', ')
export type ClawAction = {
  id: string
  label: string
  fields: ClawField[]
  hint?: string
  edit: boolean
  // Reads this same page again, with something more. It keeps its own button.
  here?: boolean
  danger?: boolean
  // Kept in the row's More menu: deleting is never the first thing to press.
  tucked?: boolean
  // The usual answer to this row.
  main?: boolean
}
export type ClawRow = {
  // The detail piece by piece, for rows that mix HQ’s own words with the gateway’s.
  words?: ClawWord[]
  // A command or answer to put on the clipboard.
  copy?: { label: string; text: string }
  // Count down to this moment under the title.
  until?: number
  // The title and detail are HQ’s own words, so the app may translate them.
  ours?: boolean
  allowanceLeft?: number
  // Another section of this gateway that settles the row.
  open?: ClawTool
  tone?: 'good' | 'idle' | 'wait' | 'bad'
  // The agent this row is about. HQ draws its face.
  bot?: string
  emoji?: string
  // A state in one or two of HQ’s own words, at the end of the row.
  status?: { label: string; tone?: 'good' | 'wait' | 'bad' }
  // How full something is, from 0 to 100.
  meter?: number
  // Offer the gateway's own web page, for what HQ cannot settle safely.
  controlUi?: boolean
  // A person must answer: draw the text as the headline.
  ask?: boolean
  diagnostics?: string
  title: string
  detail?: string
  markdown?: boolean
  diff?: boolean
  body?: string
  // Raw output most people never need. It stays closed until they ask.
  fold?: boolean
  audio?: string
  move?: ClawAction
  completedAt?: number
  table?: { columns: string[]; rows: string[][] }
  chart?: { points: { label: string; value: number }[]; line: boolean }
  bars?: { label: string; value: number }[]
  actions?: ClawAction[]
}
export type ClawGroup = {
  lane?: { scope: string; target: string; detail?: string }
  title: string
  ours?: boolean
  rows: ClawRow[]
  // This group is one widget of a dashboard. A card draws it instead of the rows.
  widget?: ClawWidget
}
export type ClawWidget = {
  // Changes when the gateway replaces the widget, so its frame starts again.
  id: string
  // Stays the same across revisions, so a hidden widget stays hidden.
  key: string
  tab: string
  // Of the dashboard’s twelve columns.
  width: number
  detail: string
  state?: string
  // An isolated frame can show it. The page asks for one only while the card is in view.
  live?: boolean
  // It already shows this session’s own progress card.
  progress?: boolean
  body: ClawRow[]
  menu: ClawAction[]
}
export type ClawToolEvent = {
  id: string
  seq: number
  at: number
  sessionKey: string
  who: string
  runId: string
  tool: string
  status: 'running' | 'done' | 'error'
  detail: string
}
// The gateway’s own log, or the events this connection received, newest last.
export type ClawLogEntry = {
  id: number
  at: string
  level?: import('./clawLog').LogLevel
  source?: string
  text: string
  // The whole redacted record, when it holds more than the text.
  raw?: string
}
export type ClawLog = {
  key: string
  kind: 'gateway' | 'events'
  file?: string
  warning?: ClawWord
  entries: ClawLogEntry[]
  save?: ClawAction
}
export type ClawScene = {
  active: boolean
  line: ClawWord[]
  phases: { id: string; title: string; on: boolean; scheduled: boolean; value: ClawWord }[]
}
export type ClawFeed = { id: string; events: ClawToolEvent[]; inspect?: ClawAction }
export type ClawDashboard = {
  key: string
  author: string
  updated: string
  running: boolean
  bot: string
  tab: string
  tabs: { id: string; title: string; add?: ClawAction; menu: ClawAction[] }[]
  open?: ClawAction
  newTab?: ClawAction
  // Absent when the gateway keeps no progress cards.
  progress?: ClawRow[]
}
// The page passes what a widget asked for. Main checks it and holds the view ticket.
export type ClawFrameInput = { profile: string } & (
  | { action: 'open'; page: string; widget: string }
  | { action: 'ask'; frame: string; method: string; params: unknown }
  | { action: 'close'; frame: string }
)
export type ClawFrameResult = { frame?: string; url?: string; ok?: boolean; result?: unknown }
export type ClawPanel = {
  id: string
  title: string
  back?: string
  live?: import('./clawLive').LiveView
  dashboard?: ClawDashboard
  feed?: ClawFeed
  log?: ClawLog
  scene?: ClawScene
  groups: ClawGroup[]
  // Shown in place of the lists when there is nothing in them.
  empty?: { title: string; detail?: string }
  refreshAfter?: number
  access: string
  notice?: string
}
export type ClawReview = {
  token: string
  heading: string
  explanation: string
  items: [string, string][]
  stoppable?: boolean
  sensitive: boolean
  danger: boolean
}
export type ClawResult = { panel?: ClawPanel; review?: ClawReview; notice?: string; ping?: number }
export type ClawInput = { profile: string } & (
  | { action: 'botModel' }
  | { action: 'controlUi' }
  | { action: 'ping' }
  | { action: 'page'; section: ClawTool; sessionKey?: string }
  | { action: 'back' | 'refresh' | 'close' | 'stop'; page: string }
  | { action: 'visit' | 'review'; page: string; id: string; values: Record<string, string> }
  | { action: 'confirm' | 'cancel'; page: string; token: string }
)
/** Jobs for the Mac's Shortcuts. Only names, ids and results leave the gateway page. */
export type ClawJobRequest =
  | { action: 'choices'; profile: string }
  | { action: 'run'; profile: string; id: string; wait?: boolean }
  | { action: 'runs'; profile: string; id: string }
export type ClawJobRun = { key: string; runId?: string; started: number; active: boolean; text: string }
export type ClawJobResult = {
  choices?: { id: string; profile: string; name: string }[]
  name?: string
  started?: number
  runId?: string
  /** The runs that were there before this one. */
  seen?: string[]
  readable?: boolean
  runs?: ClawJobRun[]
}
export type ClawToolOps = {
  clawJob: [ClawJobRequest, ClawJobResult]
  clawLive: [import('./clawLive').LiveInput, void]
  clawTool: [ClawInput, ClawResult]
  clawFrame: [ClawFrameInput, ClawFrameResult]
  clawAsk: [import('./clawAsk').ClawAskInput, import('./clawAsk').ClawAsk | undefined]
}
