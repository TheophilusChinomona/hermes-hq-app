import { ClawService, type Screens } from './service'
import { providers, search } from './providers'
import { speech } from './speech'
import { approvals, decisions } from './approvals'
import { secrets } from './secrets'
import { configuration, labs } from './configEditor'
import { pairing } from './pairing'
import { profile, members } from './profiles'
import { updates } from './updates'
import { externalSessions } from './externalSessions'
import { status } from './status'
import { diagnostics } from './diagnostics'
import { themes } from './themes'
import { skillManager } from './skills'
import { skillLibrary } from './library'
import { workshop } from './workshop'
import { pluginManager } from './plugins'
import { mcp } from './mcp'
import { channelManager } from './channels'
import { memoryImport } from './migration'
import { memorySettings } from './memory'
import { wiki } from './wiki'
import { dreaming } from './dreaming'
import { questions } from './questions'
import { custodian } from './custodian'
import { meetings } from './meetings'
import { logbook } from './logbook'
import { activity } from './activity'
import { taskProgress } from './progress'
import { dashboards } from './dashboards'
import { workboard } from './workboard'
import { agentFiles } from './agentFiles'
import { systems } from './systems'
import { cloudWorkers } from './workers'
import { projects } from './projects'
import { worktrees } from './worktrees'
import { portals } from './portals'
import { sessionWorkspace } from './sessionWorkspace'
import { liveWorkspace } from './live'
import { schedules } from './schedules'
import { agentManager } from './agents'
import { usageReport } from './usage'
export const screens: Screens = {
  externalSessions,
  status,
  usageReport,
  agentManager,
  schedules,
  liveWorkspace,
  sessionWorkspace,
  portals,
  worktrees,
  projects,
  cloudWorkers,
  systems,
  agentFiles,
  workboard,
  dashboards,
  taskProgress,
  activity,
  logbook,
  meetings,
  custodian,
  questions,
  dreaming,
  wiki,
  memorySettings,
  memoryImport,
  channelManager,
  mcp,
  pluginManager,
  workshop,
  skillLibrary,
  skillManager,
  themes,
  diagnostics,
  updates,
  profile,
  members,
  pairing,
  configuration,
  labs,
  secrets,
  providers,
  search,
  speech,
  approvals,
  decisions,
}
export const clawService = (
  ...args: ConstructorParameters<typeof ClawService> extends [Screens, ...infer Args] ? Args : never
) => new ClawService(screens, ...args)
