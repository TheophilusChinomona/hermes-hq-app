// Only named workflows and their screen-local controls cross the IPC boundary.
// Method names, raw snapshots and credentials stay with the OpenClaw connection.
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
export type ClawField = {
  key: string
  label: string
  choices?: { label: string; group?: string; detail?: string }[]
  kind: 'checklist' | 'text' | 'long' | 'secret' | 'select' | 'toggle' | 'number'
  initial?: string
  private?: boolean
  markdown?: boolean
  verbatim?: boolean
  optional?: boolean
  options?: [string, string][]
  help?: string
  limit?: number
}
export type ClawAction = {
  id: string
  label: string
  fields: ClawField[]
  hint?: string
  edit: boolean
  danger?: boolean
  // Kept in the row's More menu: deleting is never the first thing to press.
  tucked?: boolean
  // The usual answer to this row.
  main?: boolean
}
export type ClawRow = {
  allowanceLeft?: number
  // Another section of this gateway that settles the row.
  open?: ClawTool
  tone?: 'good' | 'idle' | 'wait' | 'bad'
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
  rows: ClawRow[]
}
export type ClawPanel = {
  id: string
  title: string
  back?: string
  live?: import('./clawLive').LiveView
  groups: ClawGroup[]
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
export type ClawResult = { panel?: ClawPanel; review?: ClawReview; notice?: string }
export type ClawInput = { profile: string } & (
  | { action: 'botModel' }
  | { action: 'controlUi' }
  | { action: 'page'; section: ClawTool; sessionKey?: string }
  | { action: 'back' | 'refresh' | 'close' | 'stop'; page: string }
  | { action: 'visit' | 'review'; page: string; id: string; values: Record<string, string> }
  | { action: 'confirm' | 'cancel'; page: string; token: string }
)
export type ClawToolOps = {
  clawLive: [import('./clawLive').LiveInput, void]
  clawTool: [ClawInput, ClawResult]
}
