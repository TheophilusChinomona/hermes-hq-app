import { clawTools } from './clawTools'
import { nativeGroups } from './native'
export const clawSections = {
  devices: 'Paired devices',
  nodes: 'Connected nodes',
  usage: 'Provider usage',
  logs: 'Gateway logs',
  models: 'Model catalog',
  voice: 'Speech settings',
  skills: 'Agent skills',
  plugins: 'Installed plugins',
  channels: 'Channel accounts',
  memory: 'Search memory',
  dreams: 'Dream diary',
  board: 'Workboard cards',
  files: 'Agent files',
  jobs: 'Scheduled jobs',
  ...clawTools,
}
export function sessionWorkspaceKey(query?: string) {
  if (!query?.startsWith('sessionWorkspace/')) return
  const key = query.slice('sessionWorkspace/'.length)
  if (key.length <= 512 && /^agent:[^:\s]+:[^\0-\x1f\x7f]+$/.test(key) && key.trim() === key) return key
}
export type ClawSection = keyof typeof clawSections
export type ClawRead = { profile: string; section: ClawSection; query?: string }
export type ClawItem = {
  name: string
  detail: string
  file?: string
  allowances?: { label: string; left: number }[]
}

// Keep the existing native pin IDs. The same pin opens the active account's
// tools in a connected OpenClaw window and stays a Workspace link elsewhere.
// Electron-only destinations must never be dispatched as companion URLs.
export const desktopTools: Record<string, keyof typeof clawTools> = {
  'openclaw:import-sessions': 'externalSessions',
  'openclaw:session-workspace': 'sessionWorkspace',
  'openclaw:usage-report': 'usageReport',
  'openclaw:task-progress': 'taskProgress',
  'openclaw:logbook': 'logbook',
  'openclaw:worktrees': 'worktrees',
  'openclaw:cloud-workers': 'cloudWorkers',
  'openclaw:wiki': 'wiki',
  'openclaw:skill-library': 'skillLibrary',
  'openclaw:decisions': 'decisions',
  'openclaw:agents': 'agentManager',
  'openclaw:themes': 'themes',
  'openclaw:members': 'members',
}
export const desktopGroups = nativeGroups.map(({group,entries}) => ({
  group, entries: entries.concat(Object.entries(desktopTools).flatMap(([id, key]) => {
    const parent = key === 'members' || key === 'themes' ? 'Gateway' : key === 'agentManager' ? 'Agent' : 'Work'
    return group === 'OpenClaw · ' + parent ? [{id, title:clawTools[key]}] : []
  })),
}))
export const clawPlaces: Readonly<Partial<Record<string, ClawSection>>> = {
  ...desktopTools,
  'openclaw:questions': 'questions',
  'openclaw:workboard': 'workboard',
  'openclaw:dashboards': 'dashboards',
  'openclaw:activity': 'activity',
  'openclaw:meetings': 'meetings',
  'openclaw:custodian': 'custodian',
  'openclaw:dreaming': 'dreaming',
  'openclaw:memory': 'memorySettings',
  'openclaw:memory-import': 'memoryImport',
  'openclaw:files': 'agentFiles',
  'openclaw:systems': 'systems',
  'openclaw:portals': 'portals',
  'openclaw:live': 'liveWorkspace',
  'openclaw:profile': 'profile',
  'openclaw:models': 'providers',
  'openclaw:search': 'search',
  'openclaw:voice': 'speech',
  'openclaw:approvals': 'approvals',
  'openclaw:skills': 'skillManager',
  'openclaw:skill-workshop': 'workshop',
  'openclaw:plugins': 'pluginManager',
  'openclaw:mcp': 'mcp',
  'openclaw:channels': 'channelManager',
  'openclaw:status': 'status',
  'openclaw:devices': 'pairing',
  'openclaw:config': 'configuration',
  'openclaw:secrets': 'secrets',
  'openclaw:labs': 'labs',
  'openclaw:debug': 'diagnostics',
  'openclaw:about': 'updates',
}
// Pins carried over from Workspace can have a different label from the
// corresponding section in this gateway. Keep both names discoverable.
export const clawPinLabels: Partial<Record<ClawSection, string>> = {}
for (const { entries } of desktopGroups) {
  for (const { id, title } of entries) {
    const section = clawPlaces[id]
    if (section) clawPinLabels[section] = title
  }
}

export const clawCategories: Record<ClawSection, string> = {
  externalSessions: 'Work',
  status: 'Gateway',
  pairing: 'Gateway',
  members: 'Gateway',
  configuration: 'Gateway',
  secrets: 'Gateway',
  diagnostics: 'Gateway',
  labs: 'Gateway',
  updates: 'Gateway',
  profile: 'Account',
  themes: 'Account',
  agentManager: 'Agents',
  agentFiles: 'Agents',
  providers: 'Agents',
  search: 'Agents',
  speech: 'Agents',
  decisions: 'Agents',
  approvals: 'Agents',
  sessionWorkspace: 'Work',
  questions: 'Work',
  custodian: 'Work',
  meetings: 'Work',
  workboard: 'Work',
  schedules: 'Work',
  taskProgress: 'Work',
  activity: 'Work',
  logbook: 'Work',
  dashboards: 'Work',
  systems: 'Workspace',
  liveWorkspace: 'Workspace',
  projects: 'Workspace',
  worktrees: 'Workspace',
  portals: 'Workspace',
  cloudWorkers: 'Workspace',
  memorySettings: 'Memory',
  memoryImport: 'Memory',
  wiki: 'Memory',
  dreaming: 'Memory',
  channelManager: 'Integrations',
  skillManager: 'Integrations',
  skillLibrary: 'Integrations',
  workshop: 'Integrations',
  pluginManager: 'Integrations',
  mcp: 'Integrations',
  devices: 'Quick views',
  nodes: 'Quick views',
  usageReport: 'Work',
  usage: 'Quick views',
  logs: 'Quick views',
  models: 'Quick views',
  voice: 'Quick views',
  skills: 'Quick views',
  plugins: 'Quick views',
  channels: 'Quick views',
  memory: 'Quick views',
  dreams: 'Quick views',
  board: 'Quick views',
  files: 'Quick views',
  jobs: 'Quick views',
}
// Work opens in the main window, as it does on Hermes. Setting up an agent or the gateway stays in Settings.
export function clawWorkSection(query?: string): ClawSection | undefined {
  if (!query) return
  const section = sessionWorkspaceKey(query) ? 'sessionWorkspace' : query
  if (!Object.hasOwn(clawCategories, section)) return
  const id = section as ClawSection
  return id === 'decisions' || ['Work', 'Workspace', 'Memory'].includes(clawCategories[id]) ? id : undefined
}
const workTitles: Partial<Record<ClawSection, string>> = {
  schedules: 'Jobs',
  decisions: 'Pending approvals',
  memorySettings: 'Memory',
}
export const clawTitle = (section: ClawSection) =>
  workTitles[section] ?? clawPinLabels[section] ?? clawSections[section]
export const relatedClawTools: Partial<Record<ClawSection, ClawSection[]>> = {
  status: ['diagnostics', 'configuration', 'updates'],
  devices: ['pairing'],
  nodes: ['pairing', 'systems'],
  logs: ['diagnostics'],
  models: ['providers'],
  voice: ['speech'],
  skills: ['skillManager', 'workshop'],
  plugins: ['pluginManager'],
  channels: ['channelManager'],
  memory: ['memorySettings', 'memoryImport', 'wiki'],
  dreams: ['dreaming'],
  board: ['workboard'],
  files: ['agentFiles'],
  jobs: ['schedules'],
  usage: ['usageReport', 'activity'],
}
// The order a person looks for things: what is happening, then how it is set up.
export const clawGroups = ['Work', 'Agents', 'Memory', 'Integrations', 'Workspace', 'Gateway', 'Account', 'Quick views']
// A quick view repeats a page that can also change things. List it only when
// that page is unavailable. Search, pins and links still open it directly.
export const coveredView = (section: ClawSection, available: (key: ClawSection) => boolean) => {
  const page = clawCategories[section] === 'Quick views' && relatedClawTools[section]?.[0]
  return !!page && available(page)
}
const aliases: Partial<Record<ClawSection, string>> = {
  externalSessions: 'External runner sessions import continue archive terminal Codex Claude',
  usageReport: 'Usage analytics tokens daily costs estimates model tools',
  schedules: 'Cron schedules runs history new job',
  agentManager: 'New Bot create delete agent shared photo',
  liveWorkspace: 'Terminal console shell browser tab desktop remote control computer',
  sessionWorkspace: 'Session files history fork rewind restore GitHub publish pull requests',
  workboard: 'Kanban board cards',
  approvals: 'Exec approval policies command permissions',
  pairing: 'Pair approve revoke rotate token',
  providers: 'Models configure sign in fallback default guided setup detect verify',
  diagnostics: 'Debug logs health profiling heap CPU lanes events stability RPC wake commands',
  secrets: 'Environment variables .env',
  channelManager: 'Messaging WhatsApp Telegram Nostr',
  workshop: 'Skill proposals',
  speech: 'Voice talk speech TTS',
  skillManager: 'Enable',
  members: 'Add remove user',
  updates: 'Version upgrade about',
  cloudWorkers: 'Workers environments',
  wiki: 'Knowledge vault',
  dashboards: 'Reports widgets',
  projects: 'Project repositories',
  portals: 'Web previews',
}
export const clawSearchText = (section: ClawSection, skillSearch = true) =>
  [
    'OpenClaw',
    'Open Claw',
    clawSections[section],
    clawPinLabels[section],
    aliases[section],
    section === 'skillManager' && skillSearch && 'ClawHub',
  ]
    .filter(Boolean)
    .join(' ')
