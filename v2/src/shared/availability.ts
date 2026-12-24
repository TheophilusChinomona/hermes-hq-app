import { wordsMode } from './liveWords'
import {clawSections,desktopTools,sessionWorkspaceKey} from './clawSections'
import { isSetupArea } from './modelSetup'
import type { AgentPage } from './agent'
import type { HostInfo } from './types'
import type { Destination } from '../workspace'

// Each window stays attached to one gateway. Electron enforces local-only
// operations independently, including when a stale shortcut is used.
export function isRemote(host?: HostInfo) {
  return host?.gatewayName !== undefined
}

export function isOpenClaw(host?: HostInfo) {
  return host?.engine === 'openclaw'
}

export function canOpenPreference(host: HostInfo | undefined, tab: string) {
  if (tab === 'Device Access') return host?.platform === 'darwin' && !isOpenClaw(host)
  return !isOpenClaw(host) || ['General', 'Appearance', 'Chat & browser', 'Typing & shortcuts', 'Notifications', 'Voice & microphone', 'Backup & recovery', 'About HQ Bot'].includes(tab)
}

export function canUseMicrophone(host:HostInfo|undefined,prefs:Parameters<typeof wordsMode>[0]){
  return canRecord(host,prefs.gatewayTranscription,wordsMode(prefs,host?.platform==='darwin'))
}

export function canRecord(host: HostInfo | undefined, gatewayTranscription?: boolean, recognition?: string) {
  return !!host && !isOpenClaw(host) && !host.readOnly && (!isRemote(host) || gatewayTranscription === true || (host.platform==='darwin'&&recognition==='mac'))
}

export function canOpenAgent(host: HostInfo | undefined, page: AgentPage, query?: string) {
  if (isOpenClaw(host)) {
    if (page !== 'system') return false
    const catalogs = host?.clawCatalogs
    const workspaceKey = sessionWorkspaceKey(query)
    const target = workspaceKey ? 'sessionWorkspace' : query
    if (catalogs) {
      if (target && catalogs.tools && Object.values(desktopTools).some(tool=>tool===target) &&
          !catalogs.tools.includes(target)) return false
      if (query === 'jobs' || query === 'schedules') return catalogs.jobs !== false
      if (query === 'projects') return catalogs.projects !== false
      if (query === 'skills') return catalogs.skills
      if (query === 'plugins') return catalogs.plugins
      if (query === 'skillManager') return catalogs.skills || catalogs.skillSearch || catalogs.skillTools
      if (query === 'pluginManager') return catalogs.plugins || catalogs.pluginBrowse || catalogs.pluginPages
    }
    return !query || Object.hasOwn(clawSections, query) || !!workspaceKey
  }
  if (!isRemote(host)) return true
  if (query?.startsWith('field/')) return false
  switch (page) {
    case 'memory':
      return query === 'learning'
    case 'system':
      return !query||query.startsWith('schema/')||query==='maintenance'||query==='gateway-usage'||query==='safety'||query==='machines'
    case 'model':
      return !query || query==='provider-accounts'||query==='custom-endpoints'||isSetupArea(query)
    case 'channels':
      return !query || ['catalog','webhooks','pairing'].includes(query) || /^[A-Z_][A-Z0-9_]{0,159}$/.test(query)
    case 'keys':
    case 'profile':
    case 'extensions':
    case 'session':
    case 'slash':
    case 'projects':
    case 'activity':
    case 'inbox':
      return true
    default:
      return false
  }
}

export function canOpenWork(host: HostInfo | undefined, page: Destination | 'sessions') {
  if (page === 'sessions') return true
  if (isOpenClaw(host)) return false
  if (page === 'tasks' && isRemote(host)) return host?.remoteTasks !== false
  return !isRemote(host) || page !== 'memory'
}
