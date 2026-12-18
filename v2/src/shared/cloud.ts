export const cloudLabels = {
  create: 'Create agent',
  start: 'Start agent',
  stop: 'Stop agent',
  restart: 'Restart agent',
  rename: 'Rename agent',
  resize: 'Change compute',
  grow_disk: 'Grow storage',
  update_image: 'Update Hermes',
  update_env: 'Environment variables',
  set_feature: 'Team Gateway',
  destroy: 'Delete agent',
}
export type CloudAction = keyof typeof cloudLabels
export type CloudField = {
  name: string
  type: 'string' | 'integer' | 'number' | 'boolean' | 'password'
  choices?: string[]
  initial?: string
  required: boolean
  min?: number
  max?: number
  length?: number
}
export type CloudAgent = {
  id: string
  name: string
  status: string
  health?: string
  address?: string
  version?: string
  model?: string
  size?: string
  cpu?: number
  memory?: number
  disk?: number
  diskChoices: number[]
  team?: boolean
  platforms?: string[]
  env: string[]
  region?: string
  deletes?: string
  cost?: string
  organization?: string
}
export type CloudForm = { action: CloudAction; fields: CloudField[] }
export type CloudValues = Record<string, string>
export type CloudDraft = { action: CloudAction; agent?: string; values: CloudValues }
export type CloudReview = {
  id: string
  name: string
  action: CloudAction
  lines: string[]
  warning: string
  cost?: string
  paid: boolean
}
export type CloudView = {
  account?: string
  agents: CloudAgent[]
  forms: CloudForm[]
  selected?: string
  review?: CloudReview
  message?: string
  organization?: string
  balance?: string
}
export type CloudCommand =
  | { kind: 'list' | 'login' }
  | { kind: 'logout' | 'discard'; account: string }
  | { kind: 'detail' | 'desktop' | 'connect'; account: string; agent: string }
  | { kind: 'review'; account: string; draft: CloudDraft }
  | { kind: 'confirm'; account: string; review: string; name?: string; paid: boolean }
export const cloudOnline = (status: string) => /^(running|started|active|ready|healthy|awake)$/i.test(status)
export const cloudAsleep = (status: string) =>
  /^(stopped|paused|suspended|sleeping|asleep|idle)$/i.test(status)
export const cloudPending = (status: string) =>
  /^(starting|creating|provisioning|waking|resizing|updating|stopping|restarting|pending|destroying)$/i.test(
    status,
  )
export const cloudFieldLabel = (value: string) =>
  value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\bgb\b/i, 'GB')
