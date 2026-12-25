// A destination keeps its stored route name. Drawings use stable, platform-neutral names.
export const groups = {
  Workspace: {
    bots: 'Bots',
    sessions: 'Sessions',
    jobs: 'Jobs',
    more: 'More',
    board: 'Kanban',
    files: 'Files',
    tasks: 'Tasks',
    tiles: 'Tiles',
    projects: 'Projects',
    inbox: 'Inbox',
    favorites: 'Favorites',
    terminal: 'Terminal',
    artifacts: 'Artifacts',
    review: 'Changes',
    home: 'Workspace',
  },
  Intelligence: {
    activity: 'Subagents',
    memory: 'Memory',
    skills: 'Skills',
    usage: 'Token Usage',
    status: 'Status',
    spawn: 'Spawn Tree',
    constellation: 'Star Map',
    profiles: 'Bot Profiles',
    messaging: 'Messaging',
    knowledge: 'GBrain',
    models: 'Models',
    proactive: 'Proactivity',
    capabilities: 'Capabilities',
  },
  Connections: {
    gateway: 'Gateways',
    cloud: 'SSH & Cloud',
    hooks: 'Webhooks',
    importChats: 'Import Sessions',
    market: 'Marketplace',
    connectors: 'Connectors',
    composio: 'Composio',
    providers: 'Providers',
    plugins: 'Plugins',
    servers: 'MCP Servers',
    channels: 'Channels',
    devices: 'Devices & Nodes',
  },
  Preferences: {
    settings: 'Settings',
    appearance: 'Appearance',
    notifications: 'Notifications',
    access: 'Device Access',
    billing: 'Billing',
    voice: 'Voice & Calls',
    chat: 'Chat',
    sounds: 'Sound & Haptics',
    keys: 'Keys',
    workspace: 'Workspace & Tools',
    safety: 'Privacy & Safety',
    browser: 'Browser',
    advanced: 'Advanced',
    vault: 'Passwords',
    shopping: 'Shopping',
    backup: 'Backup & Reset',
    about: 'About',
  },
  OpenClaw: {
    questions: 'Questions',
    pulse: 'Activity',
    meetings: 'Meetings',
    ask: 'Ask OpenClaw',
    dreams: 'Dreaming',
    importMemory: 'Memory Import',
    systems: 'Systems',
    portals: 'Portals',
    live: 'Live Workspace',
    profile: 'Profile',
    approvals: 'Approvals',
    workshop: 'Skill Workshop',
    config: 'Gateway Config',
    secrets: 'Secrets',
    labs: 'Labs',
    debug: 'Debug & Logs',
  },
  Composer: {
    camera: 'Camera',
    photos: 'Photos',
    addFolder: 'Add folder',
    addLink: 'Add link',
    memo: 'Voice memo',
    apps: 'Connect apps',
    commands: 'Chat commands',
    context: 'Context & tokens',
    prompts: 'Prompt library',
    history: 'Chat history',
    group: 'Group chat',
  },
  Controls: {
    search: 'Search',
    pin: 'Pin',
    add: 'Add',
    send: 'Send',
    mic: 'Microphone',
    audio: 'Voice mode',
    stop: 'Stop',
    check: 'Confirm',
    close: 'Close',
    attach: 'Attach',
    edit: 'Compose',
    copy: 'Copy',
    share: 'Share',
    trash: 'Delete',
    sidebar: 'Sidebar',
    inspector: 'Inspector',
  },
} as const

export const iconNames = {
  ...groups.Workspace,
  ...groups.Intelligence,
  ...groups.Connections,
  ...groups.Preferences,
  ...groups.OpenClaw,
  ...groups.Composer,
  ...groups.Controls,
}
export type HQPlace = keyof typeof iconNames
export const hqPlaces = Object.keys(iconNames) as HQPlace[]

// HQ's default feature colors. Desktop and the iOS generator share these assignments.
export const moreTones = {
  indigo: ['board', 'terminal', 'memory', 'spawn', 'cloud', 'knowledge', 'dreams', 'systems', 'settings'],
  teal: ['tiles', 'sessions', 'activity', 'hooks', 'usage', 'messaging', 'pulse', 'portals', 'voice'],
  orange: ['jobs', 'favorites', 'skills', 'market', 'constellation', 'meetings', 'approvals'],
  green: ['review', 'projects', 'connectors', 'status', 'live', 'importMemory', 'devices'],
  pink: ['artifacts', 'inbox', 'profiles', 'composio', 'questions', 'workshop'],
} as const satisfies Record<string, readonly HQPlace[]>

export type FeatureTone = 'blue' | keyof typeof moreTones
export function placeTone(place: HQPlace): FeatureTone {
  for (const tone of Object.keys(moreTones) as (keyof typeof moreTones)[]) {
    if (moreTones[tone].some((id) => id === place)) return tone
  }
  return 'blue'
}

// Key by identity, never by display text, sort position or selection.
export const taskTones = {
  today: 'orange',
  upcoming: 'indigo',
  inbox: placeTone('inbox'),
  bots: placeTone('bots'),
  all: placeTone('tasks'),
  logbook: 'green',
  goals: 'teal',
  suggested: 'orange',
} as const satisfies Record<string, FeatureTone>

export const tileTones = {
  metric: 'blue',
  trend: 'blue',
  chart: 'indigo',
  progress: placeTone('tiles'),
  metrics: 'teal',
  list: 'orange',
  status: 'teal',
  text: 'indigo',
} as const satisfies Record<string, FeatureTone>

// The stable symbols from TileIdeaMatcher are also the keys for the desktop idea catalog.
export const ideaTones = {
  'chart.bar.fill': tileTones.chart,
  calendar: taskTones.upcoming,
  'envelope.badge': taskTones.inbox,
  'cloud.sun.fill': taskTones.today,
  checklist: placeTone('tasks'),
  'clock.badge.checkmark': placeTone('jobs'),
  target: taskTones.goals,
  'dollarsign.circle': 'green',
  'chart.line.uptrend.xyaxis': tileTones.trend,
  'bubble.left.and.exclamationmark.bubble.right': placeTone('messaging'),
  'arrow.triangle.pull': placeTone('review'),
  'server.rack': placeTone('status'),
  airplane: 'blue',
  'person.2': 'pink',
  'figure.run': 'teal',
  newspaper: 'indigo',
  hourglass: 'orange',
  'quote.bubble': 'pink',
} as const satisfies Record<string, FeatureTone>

export const synonyms: Record<string, HQPlace> = {
  kanban: 'board',
  pinned: 'tiles',
  'quick-actions': 'favorites',
  'command-center': 'status',
  'workspace-gateways': 'cloud',
  'spawn-tree': 'spawn',
  'star-map': 'constellation',
  'plugin-page.hermes-hq-gbrain': 'knowledge',
  webhooks: 'hooks',
  'import-sessions': 'importChats',
  marketplace: 'market',
  'connect-apps': 'apps',
  'device-access': 'access',
  'config:model': 'models',
  'config:voice': 'voice',
  'config:chat': 'chat',
  'config:memory': 'memory',
  'config:workspace': 'workspace',
  'config:safety': 'safety',
  'config:browser': 'browser',
  'config:advanced': 'advanced',
  'proactivity-beta': 'proactive',
  'backup-reset': 'backup',
  passwords: 'vault',
}
export const openClaw: Record<string, HQPlace> = {
  'session-workspace': 'sessions',
  'usage-report': 'usage',
  'task-progress': 'tasks',
  logbook: 'history',
  worktrees: 'projects',
  'cloud-workers': 'cloud',
  wiki: 'knowledge',
  'skill-library': 'skills',
  decisions: 'approvals',
  agents: 'profiles',
  themes: 'appearance',
  members: 'profile',
  workboard: 'board',
  dashboards: 'tiles',
  activity: 'pulse',
  custodian: 'ask',
  dreaming: 'dreams',
  'memory-import': 'importMemory',
  'skill-workshop': 'workshop',
  mcp: 'servers',
}
// Native uses openclaw-… while desktop uses openclaw:… .
export function placeFor(id: string): HQPlace | undefined {
  const local = id.replace(/^openclaw[:-]/, '')
  if (local !== id && Object.hasOwn(openClaw, local)) return openClaw[local]
  if (Object.hasOwn(synonyms, local)) return synonyms[local]
  if (local.startsWith('plugin-page.')) return 'plugins'
  if (Object.hasOwn(iconNames, local)) return local as HQPlace
}
