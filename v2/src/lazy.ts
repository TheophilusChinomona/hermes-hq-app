import { windowHidden, onVisibilityChange, offVisibilityChange } from './windowVisibility'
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
  linkedProfile: () => import('./components/LinkedProfile').then((m) => ({ default: m.LinkedProfile })),
  compareBots: () => import('./components/CompareBots'),
  fileViewer: () => import('./components/FileViewer'),
  skills: () => import('./components/Skills'),
  connectApps: () => import('./components/ConnectApps'),
  connectionCard: () => import('./components/ConnectionCard'),
  deviceRequest: () => import('./components/DeviceRequest'),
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
  else if (page === 'skills') warm('skills')
  else if (page === 'apps' || page === 'connectors' || page === 'connect-apps') warm('connectApps')
}

export function warmIdle() {
  // Hover, focus and navigation still warm a specific destination immediately.
  // Opportunistic imports only use visible, quiet intervals.
  const queue: LazyChunk[] = ['workPage', 'agentHub', 'tasks', 'tiles', 'workspaceFiles']
  let idle: number | undefined, timer: number | undefined
  function pause() {
    if (idle !== undefined) cancelIdleCallback(idle)
    clearTimeout(timer)
    timer = idle = undefined
  }
  function schedule() {
    pause()
    if (windowHidden() || !queue.length) return
    timer = window.setTimeout(() => {
      if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(run)
      else run()
    }, 1200)
  }
  function run(deadline?: IdleDeadline) {
    idle = undefined
    if (!windowHidden() && (!deadline || deadline.timeRemaining() >= 8)) {
      const next = queue.shift()
      if (next) warm(next)
    }
    if (queue.length) schedule()
    else stop()
  }
  onVisibilityChange(schedule)
  const events = ['keydown', 'pointerdown', 'wheel', 'input']
  for (const event of events) document.addEventListener(event, schedule, { passive: true })
  function stop() {
    offVisibilityChange(schedule)
    pause()
    for (const event of events) document.removeEventListener(event, schedule)
  }
  schedule()
  return stop
}
