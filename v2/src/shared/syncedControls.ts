import { absoluteFolder } from './folderPath'
import type { Preferences } from '../store'
import type { AdvancedPreferences } from './sync'

// These controls already predate appearance sync in HQ Bot. Keep one local
// representation and translate only the settings the person actually changed.
const keys = {
  profile: 'hqn.newChatKeyBot',
  mode: 'hqn.newChatKeyMode',
  project: 'hqn.newChatKeyProject',
  ask: 'hqn.newChatAsksProject',
  tips: 'hqn.inAppTips',
  intro: 'hqn.introSplash',
} as const

export const controlKeys = new Set<string>(Object.values(keys))
export const controlSources: (keyof Preferences)[] = [
  'hideChatIntro',
  'hideChatTips',
  'newChatKey',
  'askNewProject',
]

export function publishControls(p: Preferences) {
  const values: AdvancedPreferences = {}
  if (typeof p.hideChatIntro === 'boolean') values[keys.intro] = !p.hideChatIntro
  if (typeof p.hideChatTips === 'boolean') values[keys.tips] = !p.hideChatTips
  if (typeof p.askNewProject === 'boolean') values[keys.ask] = p.askNewProject
  const selected = p.newChatKey
  if (selected) {
    values[keys.profile] = selected.profile || 'ask'
    values[keys.mode] = selected.mode
    values[keys.project] = selected.projectKey || selected.project || ''
  }
  return values
}

export function readControls(data: Record<string, unknown>): Partial<Preferences> {
  const next: Partial<Preferences> = {}
  const intro = data[keys.intro],
    tips = data[keys.tips],
    ask = data[keys.ask]
  if (typeof intro === 'boolean') next.hideChatIntro = !intro
  if (typeof tips === 'boolean') next.hideChatTips = !tips
  if (typeof ask === 'boolean') next.askNewProject = ask
  const profile = data[keys.profile],
    mode = data[keys.mode],
    project = data[keys.project]
  if (typeof profile === 'string' || typeof mode === 'string' || typeof project === 'string') {
    const handle = profile === undefined ? 'default' : profile
    const safe =
      typeof handle === 'string' && handle !== 'ask' && handle.length <= 256 && !/[\0-\x1f]/.test(handle)
    // Never turn a stale project preference into a path grant. The project
    // must be found in this profile's latest roster before creating a draft.
    const ref =
      typeof project === 'string' && project && project.length <= 4096 && !/[\0-\x1f]/.test(project)
        ? project
        : undefined
    next.newChatKey = {
      profile: safe ? handle : '',
      mode: mode === 'botChat' ? 'botChat' : 'session',
      ...(ref ? (absoluteFolder(ref) || ref.startsWith('id:') ? { projectKey: ref } : { project: ref }) : {}),
    }
  }
  return next
}

export function migrateControls(p: Preferences) {
  const fields = readControls(p.appearance)
  for (const key of controlSources) if (p[key] !== undefined) delete fields[key]
  Object.assign(p, fields)
  for (const key of controlKeys) delete p.appearance[key]
}
