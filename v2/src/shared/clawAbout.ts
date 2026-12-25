import { clawPlaces, relatedClawTools, type ClawSection } from './clawSections'

// One line under a page's name: what a person can do there.
export const clawAbout: Record<ClawSection, string> = {
  status: 'Is the gateway healthy, and does anything need you?',
  externalSessions: 'Continue chats that started in other coding tools.',
  usageReport: 'Tokens, cost and activity over time.',
  agentManager: 'Create, edit and remove the agents on this gateway.',
  schedules: 'Work that runs on its own, and how the last runs went.',
  liveWorkspace: 'Watch and use the gateway’s browser, terminal and desktop.',
  sessionWorkspace: 'Files, changes and history behind each chat.',
  portals: 'Previews your agents opened for you.',
  worktrees: 'Separate copies of a project for work in progress.',
  projects: 'Folders and repositories your agents can work in.',
  cloudWorkers: 'Extra computers that take on longer work.',
  systems: 'The computers this gateway runs on.',
  agentFiles: 'The files that shape how an agent thinks and works.',
  workboard: 'Cards your agents pick up and move along.',
  dashboards: 'Pages of live widgets your agents keep up to date.',
  taskProgress: 'What each chat is working through, step by step.',
  activity: 'Recent chats, runs and tool calls across the gateway.',
  logbook: 'A timeline of the day, captured on the gateway.',
  meetings: 'Transcripts, summaries and live captures.',
  custodian: 'Ask the gateway about itself, or have it fix something.',
  questions: 'Agents wait here until you answer.',
  dreaming: 'How memories settle while the agents are quiet.',
  wiki: 'What your agents have learned, page by page.',
  memorySettings: 'Search what your agents remember, and choose how they do it.',
  memoryImport: 'Bring memories over from other tools.',
  channelManager: 'The messaging apps people can reach your agents on.',
  mcp: 'Outside tools and data your agents can use.',
  pluginManager: 'Add-ons that extend this gateway.',
  workshop: 'Skills your agents suggest from past work.',
  skillLibrary: 'Read every skill on this gateway.',
  skillManager: 'What your agents know how to do.',
  themes: 'Looks shared by this gateway.',
  diagnostics: 'Logs, events and checks for when something is off.',
  updates: 'Versions, updates and connection details.',
  profile: 'How this gateway knows you.',
  members: 'The people who can use this gateway.',
  pairing: 'Phones, computers and nodes that can connect.',
  configuration: 'Every gateway setting, one section at a time.',
  labs: 'Try features that are still being worked on.',
  secrets: 'Keys and passwords your agents use without seeing them.',
  providers: 'Accounts and default models for this gateway.',
  search: 'How agents look things up on the web.',
  speech: 'Spoken replies, live voice and wake words.',
  approvals: 'What agents may run without asking first.',
  decisions: 'Commands waiting for a yes or no.',
  devices: 'Devices that have paired with this gateway.',
  nodes: 'Computers and phones connected right now.',
  usage: 'How much of each plan is left.',
  logs: 'The newest lines from the gateway.',
  models: 'Every model this gateway can use.',
  voice: 'Speech settings on this gateway.',
  skills: 'Skills this agent can use.',
  plugins: 'Plugins installed on this gateway.',
  channels: 'Messaging accounts on this gateway.',
  memory: 'Search what this agent remembers.',
  dreams: 'What the agents noted while dreaming.',
  board: 'Every card on the Workboard.',
  files: 'The files this agent reads first.',
  jobs: 'Jobs scheduled on this gateway.',
}

/** The pin that shares this page's drawing. */
export function clawPin(section: ClawSection): string {
  if (section === 'schedules' || section === 'jobs') return 'jobs'
  if (section === 'projects') return 'projects'
  const id = Object.keys(clawPlaces).find((key) => clawPlaces[key] === section)
  if (id) return id
  const parent = relatedClawTools[section]?.[0]
  return parent && parent !== section ? clawPin(parent) : 'openclaw:status'
}
