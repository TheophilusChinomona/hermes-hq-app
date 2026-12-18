import { clawTools } from './clawTools'
import { nativeGroups } from './native'
export const clawSections = {
  status: 'Gateway status',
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
export type ClawItem = { name: string; detail: string; file?: string }

// Keep the existing native pin IDs. The same pin opens the active account's
// tools in a connected OpenClaw window and stays a Workspace link elsewhere.
export const clawPlaces: Readonly<Partial<Record<string, ClawSection>>> = {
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
for (const { entries } of nativeGroups) {
  for (const { id, title } of entries) {
    const section = clawPlaces[id]
    if (section) clawPinLabels[section] = title
  }
}

export const clawCategories: Record<ClawSection, string> = {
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
const aliases: Partial<Record<ClawSection, string>> = {
  usageReport: 'Usage analytics tokens daily costs estimates model tools',
  schedules: 'Cron schedules runs history new job',
  agentManager: 'New Bot create delete agent shared photo',
  liveWorkspace: 'Terminal console shell browser tab desktop remote control computer',
  sessionWorkspace: 'Session files history fork rewind restore GitHub publish pull requests',
  workboard: 'Kanban board cards',
  approvals: 'Exec approval policies command permissions',
  pairing: 'Pair approve revoke rotate token',
  providers: 'Models configure sign in fallback default',
  diagnostics: 'Debug logs health',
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
