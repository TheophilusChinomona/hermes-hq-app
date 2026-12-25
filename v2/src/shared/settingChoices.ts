import { fieldLabel, type AgentConfig, type AgentField, type SettingDraft, type SettingValue } from './agent'
import { browserAccess } from './browserPolicy'
import { record } from './identity'
import { speechChoices, speechOptionLabels } from './speechSettings'

/** Hermes saves On and Off for this one as real booleans and Automatic as a word. */
export const toolUseKey = 'agent.tool_use_enforcement'
export const choiceValue = (key: string, value: string) =>
  key === toolUseKey && (value === 'true' || value === 'false') ? value === 'true' : value

// The lists HQ for iPhone offers. The gateway's schema can add to them.
export const reasoningEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export const knownChoices: Record<string, string[]> = {
  'agent.image_input_mode': ['auto', 'native', 'text'],
  'agent.service_tier': ['normal', 'fast'],
  'agent.reasoning_effort': ['', ...reasoningEfforts],
  'approvals.mode': ['manual', 'smart', 'off'],
  'code_execution.mode': ['project', 'strict'],
  'context.engine': ['compressor', 'default', 'custom'],
  'terminal.backend': ['local', 'docker', 'singularity', 'modal', 'daytona', 'ssh'],
  [toolUseKey]: ['auto', 'true', 'false'],
  ...speechChoices,
}
export const builtInPersonalities = [
  'helpful',
  'concise',
  'technical',
  'creative',
  'teacher',
  'kawaii',
  'catgirl',
  'pirate',
  'shakespeare',
  'surfer',
  'noir',
  'uwu',
  'philosopher',
  'hype',
]
export function personalities(config: Record<string, unknown>) {
  const names = ['', ...builtInPersonalities]
  for (const group of [record(config.personalities), record(record(config.agent).personalities)])
    for (const key of Object.keys(group).sort()) {
      const name = key.trim().toLowerCase()
      if (name && !['none', 'default', 'neutral'].includes(name) && !names.includes(name)) names.push(name)
    }
  return names
}

const optionLabels: Record<string, Record<string, string>> = {
  'agent.image_input_mode': { auto: 'Automatic', native: 'Native images', text: 'Text descriptions' },
  [toolUseKey]: { auto: 'Auto (recommended)', true: 'Every model', false: 'Never' },
  'terminal.backend': {
    local: 'Local',
    docker: 'Docker',
    singularity: 'Singularity',
    modal: 'Modal',
    daytona: 'Daytona',
    ssh: 'SSH',
  },
  'approvals.mode': { manual: 'Manual', smart: 'Smart', off: 'Off' },
  'agent.service_tier': { normal: 'Off', fast: 'On' },
  'code_execution.mode': { project: 'Project', strict: 'Strict' },
  'display.personality': { '': 'None' },
  'memory.provider': { '': 'Built-in only' },
  timezone: { '': 'System default' },
  ...speechOptionLabels,
}
export function optionLabel(key: string, value: string) {
  const known = optionLabels[key]?.[value]
  if (known) return known
  if (key === 'display.personality') return value.charAt(0).toUpperCase() + value.slice(1)
  if (key === 'timezone') {
    const parts = value.split('/').map((part) => part.replaceAll('_', ' '))
    const city = parts.at(-1)!
    return parts.length === 1 || parts[0] === 'Etc' ? city : city + ' (' + parts[0] + ')'
  }
  return value || 'Default'
}

// These fields do nothing while their switch is off. The saved value stays as it is.
const parentSwitch: Record<string, string> = {
  'desktop.repo_scan_roots': 'desktop.repo_scan_enabled',
  'desktop.repo_scan_exclude_paths': 'desktop.repo_scan_enabled',
  'checkpoints.max_snapshots': 'checkpoints.enabled',
}
export function heldBy(key: string, value: (key: string) => SettingValue | undefined) {
  const parent = parentSwitch[key]
  return parent && value(parent) === false ? fieldLabel(parent) : undefined
}

const real = 'browser.use_real_profile'
const address = 'browser.cdp_url'
/**
 * HQ's managed Chrome address beats the real profile in Hermes. Turning the profile on lets go of
 * that address. Turning it back off returns the one released earlier while Settings stayed open.
 */
export function linkedDraft(
  field: AgentField,
  draft: SettingDraft | undefined,
  data: AgentConfig,
  current: (key: string) => SettingValue | undefined,
  released?: string,
): { field: AgentField; draft?: SettingDraft } | undefined {
  if (field.key !== real) return
  const target = data.fields.find((row) => row.key === address)
  if (!target || target.disabled) return
  const on = draft ? draft.value === true : field.value === true
  const now = current(address)
  if (on) {
    const managed = browserAccess((key) => (key === address ? now : undefined)).address === 'managed'
    return managed ? { field: target, draft: { value: '' } } : undefined
  }
  if (now) return
  if (target.value) return { field: target }
  return released ? { field: target, draft: { value: released } } : undefined
}
export function releasedAddress(before: AgentConfig, after: AgentConfig, old?: string) {
  const find = (data: AgentConfig, key: string) => data.fields.find((row) => row.key === key)?.value
  if (find(after, real) !== true || find(after, address)) return
  const previous = find(before, address)
  return typeof previous === 'string' &&
    browserAccess((key) => (key === address ? previous : undefined)).address === 'managed'
    ? previous
    : old
}
