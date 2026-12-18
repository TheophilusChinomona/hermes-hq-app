// Central lazy module loaders so routes and dialogs can warm during idle time
// or on hover/focus without duplicating dynamic import specifiers.
export const load = {
  workPage: () => import('./components/WorkPage'),
  agentHub: () => import('./components/agent/AgentHub'),
  gatewayTools: () => import('./components/GatewayTools'),
  tileMonitor: () => import('./components/TileMonitor'),
  shellPage: () => import('./components/terminal/ShellPage'),
  tiles: () => import('./components/Tiles'),
  tasks: () => import('./components/Tasks'),
  workspaceFiles: () => import('./components/WorkspaceFiles'),
  botEditor: () => import('./components/BotEditor'),
  compareBots: () => import('./components/CompareBots'),
  fileViewer: () => import('./components/FileViewer'),
  apps: () => import('./components/Apps'),
  screen: () => import('./components/Screen'),
  watchBrowser: () => import('./components/WatchBrowser'),
  voice: () => import('./components/Voice'),
  voiceMemo: () => import('./components/VoiceMemo'),
  phoneCall: () => import('./components/PhoneCall'),
  sideChat: () => import('./components/SideChat'),
} as const

export type LazyChunk = keyof typeof load
const started = new Set<LazyChunk>()

export function warm(...keys: LazyChunk[]) {
  for (const key of keys) {
    if (started.has(key)) continue
    started.add(key)
    void load[key]().catch(() => started.delete(key))
  }
}

export function warmWork(page?: string) {
  warm('workPage')
  if (page === 'terminal') warm('shellPage')
  else if (page === 'tiles') warm('tiles')
  else if (page === 'tasks') warm('tasks')
  else if (page === 'files') warm('workspaceFiles')
  else if (page === 'skills' || page === 'apps' || page === 'connectors') warm('apps')
}

export function warmIdle() {
  const run = () => warm('workPage', 'agentHub', 'tasks', 'tiles', 'workspaceFiles')
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 1500 })
    return () => cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 800)
  return () => window.clearTimeout(id)
}
