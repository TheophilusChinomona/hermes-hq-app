import {
  cloudStopped,
  cloudFieldLabel,
  cloudOnline,
  cloudPending,
  type CloudAgent,
  type CloudDraft,
  type CloudForm,
  type CloudAction,
} from '../src/shared/cloud'
import { record } from '../src/shared/identity'
import { label } from './cloudTools'
import { regionName } from '../src/shared/cloudRegions'
import { reviewPrice } from '../src/shared/cloudPrices'

const warnings: Record<CloudAction, string> = {
  create: 'A new hosted agent can incur compute and storage charges. Check the current price in Nous Portal.',
  start: 'Running this agent can incur compute charges.',
  stop: 'Active work will stop. Stored data can still incur charges.',
  restart: 'The agent will disconnect while it restarts. Active work may be interrupted.',
  resize: 'This can change the price and restart the agent. Check the new price in Nous Portal.',
  grow_disk: 'This permanently expands storage and may increase your bill. Storage cannot shrink.',
  rename: 'The agent name will change for everyone with access.',
  set_feature: 'Changing Team Gateway affects everyone using the connected channels.',
  update_image: 'Hermes will restart to apply the new image. Active work may be interrupted.',
  update_env: 'This changes the host environment and restarts the agent. Secret values are hidden.',
  destroy: 'This permanently deletes this hosted agent and its chats, memory, files, settings and jobs.',
}
export function reviewCloud(draft: CloudDraft, forms: CloudForm[], agents: CloudAgent[]) {
  const { action } = draft
  const current = agents.find((a) => a.id === draft.agent)
  const form = forms.find((f) => f.action === action)
  if (!form || (action !== 'create' && !current) || (action === 'create' && draft.agent))
    throw Error('Refresh the list and choose an available action.')
  if (current && cloudPending(current.status)) throw Error('Wait for this agent to finish changing.')
  if (current && action === 'start' && cloudOnline(current.status))
    throw Error('This agent is already running.')
  if (current && (action === 'stop' || action === 'restart') && cloudStopped(current))
    throw Error('This agent is already stopped. Refresh to check its status.')
  const values: Record<string, unknown> = {}
  const lines: string[] = []
  const input = record(draft.values)
  if (Object.keys(input).some((k) => !form.fields.some((f) => f.name === k)))
    throw Error('The available fields changed. Review the action again.')
  for (const field of form.fields) {
    const { name, type } = field
    const raw = input[name] ?? field.initial ?? ''
    if (typeof raw !== 'string') throw Error('Check the fields and try again.')
    const v = type === 'password' ? raw : raw.trim()
    if (!v && !field.required) continue
    const fieldName = cloudFieldLabel(name)
    if (
      !v ||
      v.length > Math.min(32768, field.length ?? (type === 'password' ? 32768 : 512)) ||
      (type !== 'password' && /[\x00-\x1f\x7f]/.test(v)) ||
      (field.choices && !field.choices.includes(v))
    )
      throw Error('Check the value for ' + fieldName + '.')
    if (type === 'integer' || type === 'number' || action === 'grow_disk') {
      const n = Number(v)
      if (
        !Number.isFinite(n) ||
        (type === 'integer' && !Number.isSafeInteger(n)) ||
        n < (field.min ?? 0) ||
        n > (field.max ?? 1e9)
      )
        throw Error('Check the range for ' + fieldName + '.')
      if (
        action === 'grow_disk' &&
        (!Number.isSafeInteger(n) ||
          n <= (current?.disk ?? 0) ||
          (current?.diskChoices.length && !current.diskChoices.includes(n)))
      )
        throw Error('Choose a larger storage size offered for this agent.')
      values[name] = n
    } else if (type === 'boolean') {
      if (!['true', 'false'].includes(v)) throw Error('Choose On or Off.')
      values[name] = v === 'true'
    } else values[name] = v
    if (type !== 'password')
      lines.push(fieldName + ' · ' + (type === 'boolean' ? (v === 'true' ? 'On' : 'Off') : name === 'region' && field.choices ? regionName(v) : v))
  }
  if (action === 'update_env') {
    const key = label(values.variable)
    if (!key || !/^[_a-zA-Z][_a-zA-Z0-9]{0,127}$/.test(key))
      throw Error('Enter a valid environment variable name.')
    const remove = values.operation === 'Remove'
    if (remove && !current?.env.includes(key)) throw Error('Choose a variable listed for this agent.')
    if (!remove && !values.value) throw Error('Enter the new value.')
    if (remove) values.deleted_keys = [key]
    else values.env = { [key]: values.value }
    delete values.variable
    delete values.operation
    delete values.value
  }
  if (action === 'set_feature') values.feature_key = 'relay'
  if (action === 'rename') {
    const next = label(values.new_name, values.name)
    if (!next) throw Error('Enter a new agent name.')
    if (agents.some(a => a.id !== current?.id && a.name.toLowerCase() === next.toLowerCase()))
      throw Error('An agent with this name already exists. Choose a different name.')
  }
  const name = current?.name ?? label(values.name)
  if (!name) throw Error('Enter an agent name.')
  if (action === 'create' && agents.some((a) => a.name.toLowerCase() === name.toLowerCase()))
    throw Error('An agent with this name already exists. Open it or choose a different name.')
  return {
    args: values,
    review: {
      action,
      name,
      lines,
      warning: warnings[action],
      price: reviewPrice(action, current?.size, typeof values.size === 'string' ? values.size : undefined),
      paid: ['create', 'resize', 'grow_disk', 'start'].includes(action),
    },
  }
}
